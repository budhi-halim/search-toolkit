use std::{env,fs,path::{Path,PathBuf}};
fn copy_tree(from:&Path,to:&Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry=entry.unwrap();let dest=to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir(){copy_tree(&entry.path(),&dest);}
        else {fs::copy(entry.path(),dest).unwrap();}
    }
}
fn main(){
    let manifest=PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let root=manifest.join("../..");
    let shared=manifest.join("shared");
    if root.join("rust/lib.rs").is_file() {
        copy_tree(&root.join("rust"),&shared.join("rust"));
        copy_tree(&root.join("src"),&shared.join("src"));
    }
    println!("cargo:rerun-if-changed={}",root.join("rust").display());
    println!("cargo:rerun-if-changed={}",root.join("src").display());
    println!("cargo:rerun-if-changed=engine.js");
    println!("cargo:rerun-if-changed=entry.js");
    println!("cargo:rerun-if-changed=shared");
    assert!(shared.join("rust/lib.rs").is_file(),"Build from the repository or complete source distribution");
    let files=["index.js","core.js","documents.js","input-policy.js","query.js","client.js","scheduler.js","vendor/nearfind.js"];
    let mut code=String::from("pub const MODULES: &[(&str,&str)] = &[\n");
    for file in files {
        let path=shared.join("src").join(file).canonicalize().unwrap();
        code+=&format!("({:?},include_str!({:?})),\n",format!("src/{file}"),path);
    }
    code+=&format!("(\"src/engine.js\",include_str!({:?})),\n];\n",manifest.join("engine.js"));
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("modules.rs"),code).unwrap();
}
