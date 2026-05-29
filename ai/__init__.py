def main() -> int:
    from .ollama_report import main as _main

    return _main()


__all__ = ["main"]
