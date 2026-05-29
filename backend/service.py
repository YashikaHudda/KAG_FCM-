from typing import Any, Dict, List

from .compliance import build_transaction_rows, evaluate_transactions
from .db import fetch_transactions_and_rules


def get_flagged_transactions() -> List[Dict[str, Any]]:
    transactions, rules = fetch_transactions_and_rules()
    return evaluate_transactions(transactions, rules)


def get_dashboard_transactions() -> List[Dict[str, Any]]:
    transactions, rules = fetch_transactions_and_rules()
    return build_transaction_rows(transactions, rules)
