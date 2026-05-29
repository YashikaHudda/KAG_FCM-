from typing import Any


def create_app(*args: Any, **kwargs: Any):
    from .api import create_app as _create_app

    return _create_app(*args, **kwargs)


def main() -> int:
    from .cli import main as _main

    return _main()


__all__ = ["create_app", "main"]
