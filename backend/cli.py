import argparse
import json

from .api import create_app
from .compliance import evaluate_transactions
from .config import API_HOST, API_PORT
from .db import fetch_transactions_and_rules


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run compliance checks or start the dashboard API."
    )
    parser.add_argument(
        "--serve",
        action="store_true",
        help="Start the Flask API for the dashboard.",
    )
    parser.add_argument(
        "--host",
        default=API_HOST,
        help="Host for the Flask API when using --serve.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=API_PORT,
        help="Port for the Flask API when using --serve.",
    )
    args = parser.parse_args()

    if args.serve:
        create_app().run(host=args.host, port=args.port, debug=False)
        return 0

    try:
        transactions, rules = fetch_transactions_and_rules()
        flagged_transactions = evaluate_transactions(transactions, rules)
        print(json.dumps(flagged_transactions, indent=2))
        return 0
    except Exception as exc:
        print(f"Error: {exc}")
        return 1
