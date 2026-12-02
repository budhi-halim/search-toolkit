"""Copy into a Django application and supply authorized_rows_for(user).

This deliberately prepares only authorized rows. For larger catalogs, reuse a
SearchIndex per server process AND authorization scope/catalog version. Close
retired instances; do not create an index before the application server forks.
"""
from django.http import JsonResponse
from django.views.decorators.http import require_GET
from search_toolkit import SearchIndex, SearchError

@require_GET
def search_view(request):
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'AUTHENTICATION_REQUIRED'}, status=401)
    query = request.GET.get('q', '')
    if len(query) > 8192:
        return JsonResponse({'error': 'INPUT_TOO_LARGE'}, status=400)
    # Implement this in your application using parameterized ORM queries.
    rows = list(authorized_rows_for(request.user).values('id', 'name', 'code'))
    try:
        with SearchIndex(rows, {'fields': ['name', {'key': 'code', 'match': 'exact'}]}) as index:
            result = index.combinedSearch(query, {'includeItem': False})
        return JsonResponse(result, status=200 if result['status'] == 'valid' else 400)
    except SearchError as error:
        status = 400 if error.code.startswith(('INVALID', 'INPUT_')) else 503
        return JsonResponse({'error': error.code}, status=status)
