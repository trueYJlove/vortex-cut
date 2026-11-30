class DomainError(ValueError):
    """An expected domain validation or lookup failure with an API-safe code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
