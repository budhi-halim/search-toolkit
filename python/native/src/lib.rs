use pyo3::{prelude::*,exceptions::PyRuntimeError};
use rquickjs::{ArrayBuffer,Context,Ctx,Exception,Function,IntoJs,Module,Promise,Runtime,Value,
    loader::{BuiltinLoader,BuiltinResolver}};
use std::sync::{Arc,Mutex};
use std::time::{Duration,Instant};

#[path = "../shared/rust/lib.rs"]
mod engine;
include!(concat!(env!("OUT_DIR"),"/modules.rs"));

struct State {
    context: Context,
    _runtime: Runtime,
    deadline: Arc<Mutex<Option<Instant>>>,
}
fn js_error(ctx:&Ctx<'_>,error:rquickjs::Error)->String {
    if error.is_exception() {
        let value=ctx.catch();
        if let Ok(exception)=Exception::from_value(value.clone()) {
            return format!("{}\n{}",exception.message().unwrap_or_default(),exception.stack().unwrap_or_default());
        }
        return format!("{value:?}");
    }
    error.to_string()
}
fn native_call<'js>(ctx:Ctx<'js>,host:&Mutex<engine::python::Host>,op:String,args:Vec<u32>,buffer:ArrayBuffer<'js>)->rquickjs::Result<Value<'js>> {
    // No JS evaluation or reentrant callback occurs while these bytes are borrowed.
    let bytes=unsafe {buffer.as_bytes()}.ok_or_else(||Exception::throw_type(&ctx,"Detached transfer buffer"))?;
    let reply=host.lock().map_err(|_|Exception::throw_internal(&ctx,"Native state is poisoned"))?
        .call(&op,&args,bytes).map_err(|e|Exception::throw_internal(&ctx,&e))?;
    match reply {
        engine::python::Reply::Number(n)=>(n as u32).into_js(&ctx),
        engine::python::Reply::Bytes(bytes)=>Ok(ArrayBuffer::new(ctx,bytes)?.into_value()),
    }
}
fn register_host<'js>(ctx:Ctx<'js>,host:Arc<Mutex<engine::python::Host>>)->rquickjs::Result<()> {
    let function=Function::new(ctx.clone(),
        move |ctx:Ctx<'js>,op:String,args:Vec<u32>,buffer:ArrayBuffer<'js>| native_call(ctx,&host,op,args,buffer))?;
    ctx.globals().set("__searchNative",function)
}
impl State {
    fn new()->Result<Self,String> {
        let runtime=Runtime::new().map_err(|e|e.to_string())?;
        // Large record catalogs may have several hundred thousand searchable values.
        runtime.set_memory_limit(2usize*1024*1024*1024);
        runtime.set_max_stack_size(8*1024*1024);
        let deadline=Arc::new(Mutex::new(None::<Instant>));
        let interrupt=deadline.clone();
        runtime.set_interrupt_handler(Some(Box::new(move|| interrupt.lock().map_or(true,|x|x.is_some_and(|t|Instant::now()>=t)))));
        let mut resolver=BuiltinResolver::default();
        let mut loader=BuiltinLoader::default();
        for &(name,source) in MODULES {
            resolver.add_module(name);loader.add_module(name,source);
        }
        runtime.set_loader(resolver,loader);
        let context=Context::full(&runtime).map_err(|e|e.to_string())?;
        let host=Arc::new(Mutex::new(engine::python::Host::default()));
        let started=Instant::now();
        context.with(|ctx| {
            let result=(|| {
                ctx.globals().set("__searchClock",Function::new(ctx.clone(),move||started.elapsed().as_secs_f64()*1000.0)?)?;
                register_host(ctx.clone(),host)?;
                Module::evaluate(ctx.clone(),"entry.js",include_str!("../entry.js"))?.finish::<()>()?;
                Ok::<_,rquickjs::Error>(())
            })();
            result.map_err(|e|js_error(&ctx,e))
        })?;
        Ok(Self{context,_runtime:runtime,deadline})
    }
    fn call(&mut self,payload:&str,seconds:f64,policy:Option<Py<PyAny>>)->Result<String,String> {
        *self.deadline.lock().unwrap()=Some(Instant::now()+Duration::from_secs_f64(seconds));
        let result=self.context.with(|ctx| {
            let result=(|| {
                if let Some(policy)=policy {
                    let function=Function::new(ctx.clone(),move |ctx:Ctx<'_>,kind:String,text:String,context:String| {
                        Python::attach(|py| {
                            policy.call1(py,(kind,text,context))?.extract::<String>(py)
                        }).map_err(|e|Exception::throw_message(&ctx,&e.to_string()))
                    })?;
                    ctx.globals().set("__searchPolicy",function)?;
                }
                let call:Function=ctx.globals().get("searchToolkitCall")?;
                let promise:Promise=call.call((payload,))?;
                promise.finish::<String>()
            })();
            result.map_err(|e|js_error(&ctx,e))
        });
        let expired=self.deadline.lock().unwrap().take().is_some_and(|t|Instant::now()>=t);
        if expired { Err("TIMEOUT: Search exceeded its configured deadline".into()) } else {result}
    }
}

#[pyclass]
struct NativeIndex { state:Mutex<Option<State>> }
#[pymethods]
impl NativeIndex {
    #[new]
    fn new(py:Python<'_>)->PyResult<Self> {
        py.detach(||State::new().map(|state|Self{state:Mutex::new(Some(state))}).map_err(PyRuntimeError::new_err))
    }
    #[pyo3(signature = (payload, timeout, policy=None))]
    fn call(&self,py:Python<'_>,payload:String,timeout:f64,policy:Option<Py<PyAny>>)->PyResult<String> {
        if !timeout.is_finite()||timeout<=0.0||timeout>86400.0 {
            return Err(PyRuntimeError::new_err("Timeout must be between zero and 86400 seconds"));
        }
        py.detach(|| {
            let mut guard=self.state.lock().map_err(|_|PyRuntimeError::new_err("Native state is poisoned"))?;
            let state=guard.as_mut().ok_or_else(||PyRuntimeError::new_err("DISPOSED: Search index is closed"))?;
            state.call(&payload,timeout,policy).map_err(PyRuntimeError::new_err)
        })
    }
    fn close(&self,py:Python<'_>)->PyResult<()> {
        py.detach(|| {
            self.state.lock().map_err(|_|PyRuntimeError::new_err("Native state is poisoned"))?.take();
            Ok(())
        })
    }
}
#[pymodule]
fn _native(module:&Bound<'_,PyModule>)->PyResult<()> {
    module.add_class::<NativeIndex>()?;
    Ok(())
}
