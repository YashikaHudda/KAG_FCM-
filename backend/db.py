from typing import Any, Dict, List

import psycopg2
from psycopg2.extras import RealDictCursor

from .config import DB_CONFIG


def connect_db(config: Dict[str, Any] | None = None) -> psycopg2.extensions.connection:
    return psycopg2.connect(
        cursor_factory=RealDictCursor,
        **(config or DB_CONFIG),
    )


def _list_columns(cursor, table_name: str) -> set[str]:
    cursor.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = %s
        """,
        (table_name,),
    )
    return {row["column_name"] for row in cursor.fetchall()}


def load_transactions(cursor) -> List[Dict[str, Any]]:
    columns = _list_columns(cursor, "transactions")

    # Legacy schema support.
    if {"id", "sender", "receiver", "country", "amount", "purpose"}.issubset(columns):
        cursor.execute(
            "SELECT id, sender, receiver, country, amount, purpose FROM transactions;"
        )
        return list(cursor.fetchall())

    # Current schema support with normalized aliases used by the app.
    if {
        "transaction_id",
        "sender_name",
        "receiver_name",
        "receiver_country",
        "amount_usd",
        "purpose",
    }.issubset(columns):
        cursor.execute(
            """
            SELECT
                transaction_id AS id,
                transaction_id,
                date,
                sender_name AS sender,
                sender_name,
                sender_account_id,
                sender_country,
                sender_bank_swift,
                sender_type,
                receiver_name AS receiver,
                receiver_name,
                receiver_account_id,
                receiver_country AS country,
                receiver_country,
                receiver_bank_swift,
                receiver_type,
                amount_usd AS amount,
                amount_usd,
                currency,
                transaction_type,
                channel,
                purpose,
                is_suspicious,
                suspicious_pattern,
                risk_score,
                risk_factors,
                sender_pep,
                receiver_pep,
                sanctions_hit,
                sanctions_list,
                previous_sars,
                account_age_days,
                transaction_count_30d,
                total_amount_30d,
                _id,
                _generated
            FROM transactions;
            """
        )
        return list(cursor.fetchall())

    raise ValueError(
        "Unsupported transactions table schema. Expected either the legacy schema "
        "or the new schema with transaction_id, sender_name, receiver_name, "
        "receiver_country, amount_usd, and purpose."
    )


def _build_derived_rules() -> List[Dict[str, Any]]:
    return [
        {
            "rule_name": "Suspicious Transaction Flag",
            "description": "Source data explicitly marks the transaction as suspicious.",
            "threshold_amount": None,
            "restricted_country": None,
            "risk_level": "High",
        },
        {
            "rule_name": "Sanctions Match",
            "description": "Transaction has a sanctions hit or sanctions list match.",
            "threshold_amount": None,
            "restricted_country": None,
            "risk_level": "High",
        },
        {
            "rule_name": "PEP Exposure",
            "description": "Sender or receiver is marked as a politically exposed person.",
            "threshold_amount": None,
            "restricted_country": None,
            "risk_level": "High",
        },
        {
            "rule_name": "Prior SAR History",
            "description": "Related party has previous suspicious activity reports.",
            "threshold_amount": None,
            "restricted_country": None,
            "risk_level": "Medium",
        },
        {
            "rule_name": "Elevated Risk Score",
            "description": "Transaction risk score indicates elevated or high risk.",
            "threshold_amount": None,
            "restricted_country": None,
            "risk_level": "Medium",
        },
    ]


def _table_exists(cursor, table_name: str) -> bool:
    cursor.execute(
        """
        SELECT EXISTS (
            SELECT 1
            FROM information_schema.tables
            WHERE table_schema = 'public' AND table_name = %s
        ) AS exists
        """,
        (table_name,),
    )
    row = cursor.fetchone()
    return bool(row["exists"]) if row else False


def load_compliance_rules(cursor) -> List[Dict[str, Any]]:
    if _table_exists(cursor, "compliance_rules"):
        cursor.execute(
            "SELECT rule_name, description, threshold_amount, restricted_country, risk_level FROM compliance_rules;"
        )
        return list(cursor.fetchall())

    return _build_derived_rules()


def fetch_transactions_and_rules() -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    with connect_db() as conn:
        with conn.cursor() as cursor:
            transactions = load_transactions(cursor)
            rules = load_compliance_rules(cursor)
    return transactions, rules
