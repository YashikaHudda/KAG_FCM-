from typing import Any, Dict, List
import ast

from .config import RISK_PRIORITY


def _risk_level_from_score(score: Any) -> str:
    try:
        value = float(score or 0)
    except (TypeError, ValueError):
        return "None"

    if value >= 80:
        return "High"
    if value >= 50:
        return "Medium"
    if value > 0:
        return "Low"
    return "None"


def _parse_risk_factors(raw_value: Any) -> List[str]:
    if raw_value in (None, "", "[]"):
        return []
    if isinstance(raw_value, list):
        return [str(item) for item in raw_value if item]
    if isinstance(raw_value, str):
        try:
            parsed = ast.literal_eval(raw_value)
            if isinstance(parsed, list):
                return [str(item) for item in parsed if item]
        except (SyntaxError, ValueError):
            pass
        return [item.strip() for item in raw_value.split(",") if item.strip()]
    return [str(raw_value)]


def _explicit_matches(transaction: Dict[str, Any]) -> List[Dict[str, Any]]:
    matches: List[Dict[str, Any]] = []
    risk_score = transaction.get("risk_score")
    derived_risk_level = _risk_level_from_score(risk_score)
    suspicious_pattern = transaction.get("suspicious_pattern")
    sender_country = transaction.get("sender_country")
    receiver_country = transaction.get("receiver_country") or transaction.get("country")
    risk_factors = _parse_risk_factors(transaction.get("risk_factors"))

    if transaction.get("is_suspicious"):
        matches.append(
            {
                "rule": "Suspicious Transaction Flag",
                "description": (
                    f"Transaction marked suspicious"
                    + (
                        f" with pattern '{suspicious_pattern}'."
                        if suspicious_pattern and suspicious_pattern != "none"
                        else "."
                    )
                ),
                "risk_level": derived_risk_level if derived_risk_level != "None" else "High",
            }
        )

    if transaction.get("sanctions_hit"):
        sanctions_list = transaction.get("sanctions_list")
        matches.append(
            {
                "rule": "Sanctions Match",
                "description": (
                    f"Sanctions hit detected"
                    + (
                        f" on list '{sanctions_list}'."
                        if sanctions_list and sanctions_list != "none"
                        else "."
                    )
                ),
                "risk_level": "High",
            }
        )

    if transaction.get("sender_pep") or transaction.get("receiver_pep"):
        pep_sides = []
        if transaction.get("sender_pep"):
            pep_sides.append("sender")
        if transaction.get("receiver_pep"):
            pep_sides.append("receiver")
        matches.append(
            {
                "rule": "PEP Exposure",
                "description": f"PEP flag present on the {' and '.join(pep_sides)}.",
                "risk_level": "High",
            }
        )

    previous_sars = transaction.get("previous_sars") or 0
    try:
        previous_sars_value = int(previous_sars)
    except (TypeError, ValueError):
        previous_sars_value = 0
    if previous_sars_value > 0:
        matches.append(
            {
                "rule": "Prior SAR History",
                "description": f"Related party has {previous_sars_value} previous SAR record(s).",
                "risk_level": "High" if previous_sars_value >= 2 else "Medium",
            }
        )

    if derived_risk_level in {"High", "Medium"}:
        matches.append(
            {
                "rule": "Elevated Risk Score",
                "description": f"Risk score is {float(risk_score):.2f}.",
                "risk_level": derived_risk_level,
            }
        )

    if risk_factors:
        matches.append(
            {
                "rule": "Risk Factors Present",
                "description": "Risk factors: " + ", ".join(risk_factors),
                "risk_level": derived_risk_level if derived_risk_level != "None" else "Medium",
            }
        )

    if (
        sender_country
        and receiver_country
        and sender_country != receiver_country
        and suspicious_pattern
        and suspicious_pattern != "none"
    ):
        matches.append(
            {
                "rule": "Cross-Border Risk Corridor",
                "description": f"Cross-border transfer from {sender_country} to {receiver_country}.",
                "risk_level": derived_risk_level if derived_risk_level != "None" else "Medium",
            }
        )

    deduped: List[Dict[str, Any]] = []
    seen: set[tuple[str, str, str]] = set()
    for match in matches:
        key = (
            str(match.get("rule")),
            str(match.get("description")),
            str(match.get("risk_level")),
        )
        if key in seen:
            continue
        seen.add(key)
        deduped.append(match)
    return deduped


def rule_matches(transaction: Dict[str, Any], rule: Dict[str, Any]) -> bool:
    amount = float(transaction.get("amount", 0))
    country = transaction.get("country")
    threshold = rule.get("threshold_amount")
    restricted_country = rule.get("restricted_country")
    return (threshold is not None and amount > threshold) or (
        restricted_country and country == restricted_country
    )


def evaluate_transactions(
    transactions: List[Dict[str, Any]],
    rules: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    flagged = []
    for transaction in transactions:
        amount = float(transaction.get("amount", 0))
        country = transaction.get("country")

        if "is_suspicious" in transaction or "risk_score" in transaction:
            for match in _explicit_matches(transaction):
                flagged.append(
                    {
                        "transaction_id": transaction.get("id"),
                        "sender": transaction.get("sender"),
                        "receiver": transaction.get("receiver"),
                        "amount": amount,
                        "country": country,
                        "purpose": transaction.get("purpose"),
                        "rule": match.get("rule"),
                        "description": match.get("description"),
                        "risk_level": match.get("risk_level"),
                    }
                )
            continue

        for rule in rules:
            if rule_matches(transaction, rule):
                flagged.append(
                    {
                        "transaction_id": transaction.get("id"),
                        "sender": transaction.get("sender"),
                        "receiver": transaction.get("receiver"),
                        "amount": amount,
                        "country": country,
                        "purpose": transaction.get("purpose"),
                        "rule": rule.get("rule_name"),
                        "description": rule.get("description"),
                        "risk_level": rule.get("risk_level"),
                    }
                )
    return flagged


def build_transaction_rows(
    transactions: List[Dict[str, Any]],
    rules: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for transaction in transactions:
        if "is_suspicious" in transaction or "risk_score" in transaction:
            matches = _explicit_matches(transaction)
        else:
            matches = []
            for rule in rules:
                if rule_matches(transaction, rule):
                    matches.append(
                        {
                            "rule": rule.get("rule_name"),
                            "description": rule.get("description"),
                            "risk_level": rule.get("risk_level"),
                        }
                    )

        highest_risk = "None"
        if matches:
            highest_match = max(
                matches,
                key=lambda match: RISK_PRIORITY.get(match.get("risk_level", "Low"), 0),
            )
            highest_risk = highest_match.get("risk_level") or "None"

        rows.append(
            {
                "id": transaction.get("id"),
                "sender": transaction.get("sender"),
                "receiver": transaction.get("receiver"),
                "country": transaction.get("country"),
                "amount": float(transaction.get("amount", 0)),
                "purpose": transaction.get("purpose"),
                "date": transaction.get("date"),
                "currency": transaction.get("currency"),
                "transaction_type": transaction.get("transaction_type"),
                "channel": transaction.get("channel"),
                "sender_country": transaction.get("sender_country"),
                "receiver_country": transaction.get("receiver_country"),
                "risk_score": float(transaction.get("risk_score", 0) or 0),
                "is_suspicious": bool(transaction.get("is_suspicious")),
                "sanctions_hit": bool(transaction.get("sanctions_hit")),
                "flagged": bool(matches),
                "risk_level": highest_risk,
                "flag_reasons": matches,
            }
        )

    return rows
