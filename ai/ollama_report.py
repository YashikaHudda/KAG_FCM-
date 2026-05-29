import argparse
import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import requests

from backend.db import fetch_transactions_and_rules
from backend.service import get_flagged_transactions


OLLAMA_API_URL = os.getenv("OLLAMA_API_URL", "http://localhost:11434/api/generate")
DEFAULT_OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "gemma:2b")
OLLAMA_FALLBACK_MODELS = [
    item.strip()
    for item in os.getenv("OLLAMA_FALLBACK_MODELS", "llama3.2:1b,gemma:2b").split(",")
    if item.strip()
]
OLLAMA_AUTO_PULL = os.getenv("OLLAMA_AUTO_PULL", "true").strip().lower() in {
    "1",
    "true",
    "yes",
    "y",
}
OLLAMA_TIMEOUT_SECONDS = int(os.getenv("OLLAMA_TIMEOUT_SECONDS", "180"))
OLLAMA_PULL_TIMEOUT_SECONDS = int(os.getenv("OLLAMA_PULL_TIMEOUT_SECONDS", "1800"))


def _ollama_base_url() -> str:
    parsed = urlparse(OLLAMA_API_URL)
    return f"{parsed.scheme}://{parsed.netloc}"


def _extract_ollama_error(response: requests.Response) -> str:
    try:
        data = response.json()
        if isinstance(data, dict) and data.get("error"):
            return str(data["error"])
    except ValueError:
        pass
    text = (response.text or "").strip()
    return text or f"HTTP {response.status_code}"


def _get_generate_options() -> Dict[str, Any]:
    options: Dict[str, Any] = {}
    if "OLLAMA_NUM_CTX" in os.environ:
        options["num_ctx"] = int(os.environ["OLLAMA_NUM_CTX"])
    else:
        options["num_ctx"] = 256

    if "OLLAMA_NUM_PREDICT" in os.environ:
        options["num_predict"] = int(os.environ["OLLAMA_NUM_PREDICT"])
    else:
        options["num_predict"] = 256

    if "OLLAMA_NUM_THREAD" in os.environ:
        options["num_thread"] = int(os.environ["OLLAMA_NUM_THREAD"])

    if "OLLAMA_TEMPERATURE" in os.environ:
        options["temperature"] = float(os.environ["OLLAMA_TEMPERATURE"])
    else:
        options["temperature"] = 0.1

    use_mmap_value = os.getenv("OLLAMA_USE_MMAP", "true").strip().lower()
    options["use_mmap"] = use_mmap_value in {"1", "true", "yes", "y"}

    use_mlock_value = os.getenv("OLLAMA_USE_MLOCK", "false").strip().lower()
    options["use_mlock"] = use_mlock_value in {"1", "true", "yes", "y"}

    return options


def _list_installed_models() -> List[Dict[str, Any]]:
    url = f"{_ollama_base_url()}/api/tags"
    response = requests.get(url, timeout=10)
    response.raise_for_status()
    payload = response.json()
    models = payload.get("models", [])
    return models if isinstance(models, list) else []


def _model_is_installed(model: str, tags: Optional[List[Dict[str, Any]]] = None) -> bool:
    if not model:
        return False
    tags = tags if tags is not None else _list_installed_models()
    normalized = model.strip()
    for item in tags:
        name = item.get("name") or item.get("model")
        if name == normalized:
            return True
    return False


def _pull_model(model: str) -> None:
    url = f"{_ollama_base_url()}/api/pull"
    payload = {"name": model, "stream": True}
    response = requests.post(
        url,
        json=payload,
        stream=True,
        timeout=(10, OLLAMA_PULL_TIMEOUT_SECONDS),
    )
    if response.status_code >= 400:
        raise requests.HTTPError(
            f"Unable to pull Ollama model '{model}': {_extract_ollama_error(response)}",
            response=response,
        )

    for line in response.iter_lines(decode_unicode=True):
        if not line:
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            continue
        status = data.get("status")
        if status == "success":
            return

    raise requests.RequestException(f"Pull for Ollama model '{model}' did not complete.")


def _resolve_default_model() -> str:
    value = (DEFAULT_OLLAMA_MODEL or "").strip()
    if value.lower() != "auto":
        return value or "gemma:2b"

    try:
        tags = _list_installed_models()
    except requests.RequestException:
        return "gemma:2b"

    if not tags:
        return "gemma:2b"

    def model_size(item: Dict[str, Any]) -> int:
        try:
            return int(item.get("size", 0))
        except (TypeError, ValueError):
            return 0

    smallest = sorted(tags, key=model_size)[0]
    return str(smallest.get("name") or smallest.get("model") or "gemma:2b")


def _build_model_candidates(requested_model: Optional[str]) -> List[str]:
    candidates: List[str] = []
    for item in [requested_model, _resolve_default_model(), *OLLAMA_FALLBACK_MODELS]:
        if not item:
            continue
        cleaned = str(item).strip()
        if cleaned and cleaned not in candidates:
            candidates.append(cleaned)

    try:
        tags = _list_installed_models()
        tags_by_size = sorted(tags, key=lambda m: int(m.get("size", 0) or 0))
        for item in tags_by_size:
            name = item.get("name") or item.get("model")
            if name and name not in candidates:
                candidates.append(str(name))
    except requests.RequestException:
        pass

    return candidates


def _generate_once(prompt: str, model: str) -> str:
    payload = {
        "model": model,
        "prompt": prompt,
        "options": _get_generate_options(),
    }
    response = requests.post(
        OLLAMA_API_URL,
        json=payload,
        stream=True,
        timeout=(10, OLLAMA_TIMEOUT_SECONDS),
    )
    if response.status_code >= 400:
        raise requests.HTTPError(
            f"Ollama /api/generate failed for model '{model}': {_extract_ollama_error(response)}",
            response=response,
        )

    output = ""
    for line in response.iter_lines(decode_unicode=True):
        if not line:
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict) and "response" in data:
            output += str(data["response"])

    return output or response.text


def query_ollama(prompt: str, model: Optional[str] = None) -> Tuple[str, str]:
    last_error: Optional[BaseException] = None
    candidates = _build_model_candidates(model)

    for candidate in candidates:
        try:
            if OLLAMA_AUTO_PULL and not _model_is_installed(candidate):
                _pull_model(candidate)
            return _generate_once(prompt, candidate), candidate
        except requests.RequestException as exc:
            last_error = exc
            error_text = str(exc).lower()
            if "unable to allocate cpu buffer" in error_text:
                continue
            if "error loading model" in error_text:
                continue
            if "not found" in error_text and OLLAMA_AUTO_PULL:
                continue
            break

    if isinstance(last_error, BaseException):
        raise last_error
    raise requests.RequestException("Ollama request failed without an error payload.")


def _format_amount(value: Any) -> str:
    try:
        return f"{float(value):.2f}"
    except (TypeError, ValueError):
        return str(value)


def build_project_database_context(
    transactions: List[Dict[str, Any]],
    rules: List[Dict[str, Any]],
    flagged_transactions: List[Dict[str, Any]],
    max_transactions: int = 20,
    max_flagged: int = 20,
) -> str:
    flagged_transaction_ids = sorted(
        {item.get("transaction_id") for item in flagged_transactions if item.get("transaction_id") is not None}
    )
    non_flagged_transaction_ids = sorted(
        {
            transaction.get("id")
            for transaction in transactions
            if transaction.get("id") not in flagged_transaction_ids
        }
    )

    flagged_by_id: Dict[Any, List[Dict[str, Any]]] = {}
    for item in flagged_transactions:
        flagged_by_id.setdefault(item.get("transaction_id"), []).append(item)

    lines: List[str] = [
        "Project database context",
        f"- Total transactions in database: {len(transactions)}",
        f"- Total monitoring rules available: {len(rules)}",
        f"- Total flagged transaction hits: {len(flagged_transactions)}",
        f"- Flagged transaction IDs: {', '.join(str(item) for item in flagged_transaction_ids) if flagged_transaction_ids else 'None'}",
        f"- Non-flagged transaction IDs: {', '.join(str(item) for item in non_flagged_transaction_ids) if non_flagged_transaction_ids else 'None'}",
        "",
        "Monitoring rules",
    ]

    if rules:
        for index, rule in enumerate(rules, start=1):
            threshold = rule.get("threshold_amount")
            restricted_country = rule.get("restricted_country")
            conditions: List[str] = []
            if threshold is not None:
                conditions.append(f"amount > {_format_amount(threshold)} USD")
            if restricted_country:
                conditions.append(f"country = {restricted_country}")

            lines.append(
                f"{index}. {rule.get('rule_name')} | Risk: {rule.get('risk_level')} | "
                f"Description: {rule.get('description')} | "
                f"Condition: {', '.join(conditions) if conditions else 'N/A'}"
            )
    else:
        lines.append("No compliance rules found.")

    lines.extend(["", "Transactions"])
    if transactions:
        for index, transaction in enumerate(transactions[:max_transactions], start=1):
            lines.append(
                f"{index}. ID {transaction.get('id')} | {transaction.get('sender')} -> "
                f"{transaction.get('receiver')} | {_format_amount(transaction.get('amount'))} USD | "
                f"{transaction.get('sender_country')} -> {transaction.get('receiver_country') or transaction.get('country')} | "
                f"Purpose: {transaction.get('purpose')}"
            )
    else:
        lines.append("No transactions found.")

    if len(transactions) > max_transactions:
        lines.append(f"...and {len(transactions) - max_transactions} more transactions.")

    lines.extend(["", "Derived compliance facts"])
    if flagged_transaction_ids:
        for transaction_id in flagged_transaction_ids:
            matches = flagged_by_id.get(transaction_id, [])
            reasons = ", ".join(
                f"{item.get('rule')} ({item.get('risk_level')})"
                for item in matches
            )
            lines.append(
                f"- Transaction {transaction_id} is flagged because of: {reasons}"
            )
    else:
        lines.append("- No transactions are currently flagged.")

    if non_flagged_transaction_ids:
        lines.append(
            "- Transactions not flagged: "
            + ", ".join(str(item) for item in non_flagged_transaction_ids)
        )

    lines.extend(["", "Flagged transaction matches"])
    if flagged_transactions:
        for index, transaction in enumerate(flagged_transactions[:max_flagged], start=1):
            lines.append(
                f"{index}. Transaction {transaction.get('transaction_id')} | "
                f"{transaction.get('sender')} -> {transaction.get('receiver')} | "
                f"{_format_amount(transaction.get('amount'))} USD | {transaction.get('country')} | "
                f"Rule: {transaction.get('rule')} | Risk: {transaction.get('risk_level')} | "
                f"Reason: {transaction.get('description')}"
            )
    else:
        lines.append("No flagged transaction matches found.")

    if len(flagged_transactions) > max_flagged:
        lines.append(
            f"...and {len(flagged_transactions) - max_flagged} more flagged transaction matches."
        )

    return "\n".join(lines)


def build_grounded_prompt_request(prompt: Optional[str] = None) -> str:
    transactions, rules = fetch_transactions_and_rules()
    flagged_transactions = get_flagged_transactions()
    user_prompt = prompt or "Give a short compliance monitoring summary for the current dashboard."
    project_context = build_project_database_context(
        transactions,
        rules,
        flagged_transactions,
    )

    return "\n".join(
        [
            "You are the Finance Compliance Monitoring Agent for this project.",
            "Answer using only the database context provided below.",
            "Do not use external knowledge, Google-like facts, or invented transactions.",
            "If the answer is not supported by the provided database context, say that clearly.",
            "When relevant, cite transaction IDs, rule names, countries, amounts, and risk levels from the context.",
            "Treat the derived compliance facts below as the source of truth for flagged vs non-flagged transactions.",
            "Never mention a transaction ID, rule hit, or country relationship that is not explicitly present in the context.",
            "Keep the answer concise and factual.",
            "",
            project_context,
            "",
            f"User question: {user_prompt}",
        ]
    )


def build_compliance_report_prompt(
    flagged_transactions: List[Dict[str, Any]],
    max_items: int = 20,
    short: bool = False,
) -> str:
    if not flagged_transactions:
        return (
            "You are a compliance analyst. There are currently no flagged transactions to review. "
            "Provide a short compliance summary noting that no violations were found."
        )

    lines: List[str] = [
        "You are a senior compliance analyst.",
        "Review the following flagged transactions and provide a compliance report.",
    ]

    if short:
        lines.extend(
            [
                "Provide a concise executive summary with risk categories, top findings, and recommended next steps.",
                "Keep it brief and focused for a senior compliance manager.",
            ]
        )
    else:
        lines.extend(
            [
                "Include a high-level summary, risk categories, root causes, recommended next steps, and a short explanation for each transaction.",
                "Use headings, bullet points, and clear recommendations.",
            ]
        )

    lines.extend(["", "Flagged transactions:"])

    for index, transaction in enumerate(flagged_transactions[:max_items], start=1):
        lines.append(
            f"{index}. Transaction {transaction.get('transaction_id')} from {transaction.get('sender')} "
            f"to {transaction.get('receiver')} for {transaction.get('amount')} USD in {transaction.get('country')}: "
            f"{transaction.get('purpose')}. Rule: {transaction.get('rule')} ({transaction.get('risk_level')}). "
            f"{transaction.get('description')}"
        )

    if len(flagged_transactions) > max_items:
        lines.append(
            f"...and {len(flagged_transactions) - max_items} more flagged transactions."
        )

    lines.append("")
    lines.append("Do not invent additional transactions. Use only the data provided above.")
    return "\n".join(lines)


def build_fallback_compliance_report(
    flagged_transactions: List[Dict[str, Any]],
    summary: bool = False,
    prompt: Optional[str] = None,
    error_message: Optional[str] = None,
) -> str:
    lines: List[str] = [
        "Compliance Report Fallback",
        "",
        "The AI model was unavailable, so this report was generated from the flagged transaction data already available in the backend.",
    ]

    if error_message:
        lines.extend(["", f"AI failure: {error_message}"])

    if prompt:
        lines.extend(["", f"Requested prompt: {prompt}"])

    if not flagged_transactions:
        lines.extend(
            [
                "",
                "No flagged transactions were found in the current dataset.",
                "Recommendation: continue routine monitoring.",
            ]
        )
        return "\n".join(lines)

    total_amount = sum(float(item.get("amount", 0)) for item in flagged_transactions)
    high_risk_count = sum(
        1 for item in flagged_transactions if item.get("risk_level") == "High"
    )
    unique_rules = sorted(
        {item.get("rule") for item in flagged_transactions if item.get("rule")}
    )

    lines.extend(
        [
            "",
            "Summary",
            f"- Flagged transaction hits: {len(flagged_transactions)}",
            f"- High-risk hits: {high_risk_count}",
            f"- Total flagged amount: {total_amount:.2f} USD",
            f"- Triggered rules: {', '.join(unique_rules) if unique_rules else 'None'}",
        ]
    )

    if summary:
        lines.extend(
            [
                "",
                "Recommendations",
                "- Review all high-risk transactions first.",
                "- Validate source and destination parties for restricted-country transfers.",
                "- Escalate repeated high-value transaction patterns for compliance review.",
            ]
        )
        return "\n".join(lines)

    lines.extend(["", "Flagged Transactions"])
    for index, transaction in enumerate(flagged_transactions, start=1):
        lines.append(
            f"{index}. Transaction {transaction.get('transaction_id')} | "
            f"{transaction.get('sender')} -> {transaction.get('receiver')} | "
            f"{transaction.get('amount')} USD | {transaction.get('country')} | "
            f"Rule: {transaction.get('rule')} | Risk: {transaction.get('risk_level')}"
        )

    lines.extend(
        [
            "",
            "Recommendations",
            "- Confirm supporting documents for high-value transfers.",
            "- Review sanctions and jurisdiction exposure for restricted-country transactions.",
            "- Escalate any repeated high-risk entities for enhanced due diligence.",
        ]
    )
    return "\n".join(lines)


def build_prompt_fallback_response(
    prompt: str,
    error_message: Optional[str] = None,
) -> str:
    lines = [
        "Ollama Prompt Fallback",
        "",
        "The frontend prompt reached the backend, but Ollama could not return a live answer.",
        "",
        f"Prompt: {prompt}",
    ]

    if error_message:
        lines.extend(["", f"AI failure: {error_message}"])

    lines.extend(
        [
            "",
            "Next steps",
            "- Retry once Ollama is healthy.",
            "- Try a smaller Ollama model if memory is constrained.",
            "- Keep using compliance report mode if you need a deterministic fallback.",
        ]
    )
    return "\n".join(lines)


def build_direct_prompt_request(prompt: Optional[str] = None) -> str:
    return build_grounded_prompt_request(prompt)


def build_database_prompt_response(prompt: Optional[str] = None) -> str:
    transactions, rules = fetch_transactions_and_rules()
    flagged_transactions = get_flagged_transactions()
    user_prompt = (prompt or "Give a short compliance monitoring summary for the current dashboard.").strip()
    lowered_prompt = user_prompt.lower()

    transactions_by_id = {
        transaction.get("id"): transaction for transaction in transactions if transaction.get("id") is not None
    }
    flagged_by_id: Dict[Any, List[Dict[str, Any]]] = {}
    for item in flagged_transactions:
        flagged_by_id.setdefault(item.get("transaction_id"), []).append(item)

    lines: List[str] = ["Database-grounded answer", ""]

    transaction_id_match = re.search(
        r"\btransaction\s+([a-z0-9\-]+)\b|\bid\s+([a-z0-9\-]+)\b|\b#([a-z0-9\-]+)\b",
        lowered_prompt,
    )
    requested_transaction_id = None
    if transaction_id_match:
        for group in transaction_id_match.groups():
            if group:
                requested_transaction_id = group.upper()
                break

    if requested_transaction_id is not None:
        transaction = None
        for transaction_key, transaction_value in transactions_by_id.items():
            if str(transaction_key).upper() == requested_transaction_id:
                transaction = transaction_value
                requested_transaction_id = str(transaction_key)
                break
        if transaction is None:
            transaction = None

    if requested_transaction_id is not None and transaction is not None:
        matches = flagged_by_id.get(requested_transaction_id, [])
        lines.extend(
            [
                f"Transaction {requested_transaction_id}",
                f"- Sender: {transaction.get('sender')}",
                f"- Receiver: {transaction.get('receiver')}",
                f"- Sender country: {transaction.get('sender_country')}",
                f"- Receiver country: {transaction.get('receiver_country') or transaction.get('country')}",
                f"- Amount: {_format_amount(transaction.get('amount'))} USD",
                f"- Purpose: {transaction.get('purpose')}",
                f"- Status: {'Flagged' if matches else 'Compliant'}",
            ]
        )
        if matches:
            lines.append("- Flag reasons:")
            for item in matches:
                lines.append(
                    f"  {item.get('rule')} ({item.get('risk_level')}): {item.get('description')}"
                )
        return "\n".join(lines)

    if "rule" in lowered_prompt:
        lines.append("Monitoring rules in the project data")
        for index, rule in enumerate(rules, start=1):
            conditions: List[str] = []
            if rule.get("threshold_amount") is not None:
                conditions.append(f"amount > {_format_amount(rule.get('threshold_amount'))} USD")
            if rule.get("restricted_country"):
                conditions.append(f"country = {rule.get('restricted_country')}")
            lines.append(
                f"- {index}. {rule.get('rule_name')} | Risk: {rule.get('risk_level')} | "
                f"Condition: {', '.join(conditions) if conditions else 'N/A'}"
            )

    if any(keyword in lowered_prompt for keyword in ["flag", "risk", "why", "suspicious", "violation"]):
        if rules and len(lines) > 2:
            lines.append("")
        lines.append("Flagged transactions from the project database")
        if not flagged_by_id:
            lines.append("- None")
        else:
            for transaction_id in sorted(flagged_by_id):
                transaction = transactions_by_id.get(transaction_id, {})
                lines.append(
                    f"- Transaction {transaction_id}: {transaction.get('sender')} -> {transaction.get('receiver')} | "
                    f"{_format_amount(transaction.get('amount'))} USD | "
                    f"{transaction.get('sender_country')} -> {transaction.get('receiver_country') or transaction.get('country')}"
                )
                for item in flagged_by_id[transaction_id]:
                    lines.append(
                        f"  {item.get('rule')} ({item.get('risk_level')}): {item.get('description')}"
                    )

    if any(keyword in lowered_prompt for keyword in ["summary", "overview", "dashboard", "total", "all"]):
        if len(lines) > 2:
            lines.append("")
        lines.extend(
            [
                "Dashboard summary",
                f"- Total transactions: {len(transactions)}",
                f"- Flagged transactions: {len(flagged_by_id)}",
                f"- Compliant transactions: {len(transactions) - len(flagged_by_id)}",
                f"- Average risk score across transactions: {sum(float(item.get('risk_score') or 0) for item in transactions) / len(transactions):.2f}"
                if transactions
                else "- Average risk score across transactions: 0.00",
            ]
        )

    if any(keyword in lowered_prompt for keyword in ["country", "corridor", "usa", "uk", "gbr", "rus", "syr", "ae", "hkg", "deu", "mex", "tur"]):
        country_totals: Dict[str, List[str]] = {}
        for transaction in transactions:
            country = transaction.get("receiver_country") or transaction.get("country")
            transaction_id = transaction.get("id")
            if not country or transaction_id is None:
                continue
            country_totals.setdefault(str(country), []).append(str(transaction_id))

        if len(lines) > 2:
            lines.append("")
        lines.append("Country distribution")
        for country in sorted(country_totals):
            lines.append(
                f"- {country}: transactions {', '.join(str(item) for item in country_totals[country])}"
            )

    if len(lines) == 2:
        lines.extend(
            [
                "Project snapshot",
                f"- Total transactions: {len(transactions)}",
                f"- Flagged transaction IDs: {', '.join(str(item) for item in sorted(flagged_by_id)) if flagged_by_id else 'None'}",
                f"- Monitoring rules: {', '.join(str(rule.get('rule_name')) for rule in rules) if rules else 'None'}",
                "- Ask about flagged transactions, rules, transaction IDs, amounts, or country corridors for a more specific database answer.",
            ]
        )

    return "\n".join(lines)


def build_report_request_prompt(
    prompt: Optional[str] = None,
    summary: bool = False,
) -> str:
    if prompt:
        return prompt

    flagged_transactions = get_flagged_transactions()
    return build_compliance_report_prompt(
        flagged_transactions,
        short=summary,
    )


def generate_ai_report(
    prompt: Optional[str] = None,
    summary: bool = False,
    model: Optional[str] = None,
    mode: str = "report",
) -> Dict[str, Any]:
    if mode == "prompt":
        resolved_prompt = build_direct_prompt_request(prompt)
        report_text = build_database_prompt_response(prompt)
        return {
            "report_text": report_text,
            "prompt": resolved_prompt,
            "summary": summary,
            "model": "project-db-grounded",
            "request_mode": mode,
            "fallback_used": False,
            "fallback_reason": None,
        }
    else:
        resolved_prompt = build_report_request_prompt(
            prompt=prompt,
            summary=summary,
        )
    try:
        report_text, used_model = query_ollama(resolved_prompt, model=model)
        return {
            "report_text": report_text,
            "prompt": resolved_prompt,
            "summary": summary,
            "model": used_model,
            "request_mode": mode,
            "fallback_used": False,
            "fallback_reason": None,
        }
    except requests.RequestException as exc:
        if mode == "prompt":
            fallback_text = build_prompt_fallback_response(
                resolved_prompt,
                error_message=str(exc),
            )
        else:
            flagged_transactions = get_flagged_transactions()
            fallback_text = build_fallback_compliance_report(
                flagged_transactions,
                summary=summary,
                prompt=prompt,
                error_message=str(exc),
            )
        return {
            "report_text": fallback_text,
            "prompt": resolved_prompt,
            "summary": summary,
            "model": model or _resolve_default_model(),
            "request_mode": mode,
            "fallback_used": True,
            "fallback_reason": str(exc),
        }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Generate an Ollama-powered compliance report or send a custom prompt."
    )
    parser.add_argument(
        "prompt",
        nargs="*",
        help="Custom prompt text to send to the Ollama model.",
    )
    parser.add_argument(
        "--report",
        action="store_true",
        help="Generate a compliance report from the database using flagged transactions.",
    )
    parser.add_argument(
        "--summary",
        action="store_true",
        help="Generate a shorter executive summary report when using --report.",
    )
    parser.add_argument(
        "--output",
        "-o",
        help="Save the Ollama response to a file.",
    )

    args = parser.parse_args()

    if args.report:
        prompt = build_report_request_prompt(summary=args.summary)
    elif args.prompt:
        prompt = " ".join(args.prompt)
    else:
        parser.error("Provide a custom prompt or use --report to generate a compliance report.")

    try:
        response_text, used_model = query_ollama(prompt)
        print(response_text)
        if args.output:
            with open(args.output, "w", encoding="utf-8") as output_file:
                output_file.write(response_text)
            print(f"Saved report to {args.output}")
        print(f"Model: {used_model}")
        return 0
    except requests.RequestException as exc:
        print(f"Request failed: {exc}")
        return 1
