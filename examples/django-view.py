"""Copy into a Django application and supply authorized_rows_for(user).

This deliberately prepares only authorized rows. For larger catalogs, reuse a
SearchIndex per server process AND authorization scope/catalog version. Close
retired instances; do not create an index before the application server forks.
"""
from django.http import JsonResponse
from django.views.decorators.http import require_GET
from search_toolkit import SearchError
from search_toolkit.django import DjangoSearchIndex

@require_GET
def search_view(request):
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'AUTHENTICATION_REQUIRED'}, status=401)
    query = request.GET.get('q', '')
    if len(query) > 8192:
        return JsonResponse({'error': 'INPUT_TOO_LARGE'}, status=400)
    # Implement this in your application using parameterized ORM queries.
    try:
        with DjangoSearchIndex(
            lambda: authorized_rows_for(request.user),
            ['name', {'key': 'code', 'match': 'exact'}],
            scope_key=f'user:{request.user.pk}',
        ) as index:
            result = index.combinedSearch(query, {'includeItem': False})
        return JsonResponse(result, status=200 if result['status'] == 'valid' else 400)
    except SearchError as error:
        status = 400 if error.code.startswith(('INVALID', 'INPUT_')) else 503
        return JsonResponse({'error': error.code}, status=status)
