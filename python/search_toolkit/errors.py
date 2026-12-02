class SearchError(Exception):
    """A stable, machine-readable Search Toolkit error."""
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
