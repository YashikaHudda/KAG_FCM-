from flask import Flask, jsonify, request
from flask_cors import CORS

from ai.ollama_report import generate_ai_report
from .service import get_dashboard_transactions, get_flagged_transactions


def create_app() -> Flask:
    app = Flask(__name__)
    CORS(app)

    @app.get("/api/health")
    def health_check():
        return jsonify({"status": "ok"})

    @app.get("/api/transactions")
    def list_transactions():
        try:
            return jsonify(get_dashboard_transactions())
        except Exception as exc:
            return jsonify({"error": str(exc)}), 500

    @app.get("/api/flagged-transactions")
    def list_flagged_transactions():
        try:
            return jsonify(get_flagged_transactions())
        except Exception as exc:
            return jsonify({"error": str(exc)}), 500

    @app.post("/api/ai-report")
    def generate_report():
        payload = request.get_json(silent=True) or {}
        try:
            result = generate_ai_report(
                prompt=payload.get("prompt"),
                summary=bool(payload.get("summary", False)),
                model=payload.get("model"),
                mode=payload.get("mode", "report"),
            )
            return jsonify(result)
        except Exception as exc:
            return jsonify({"error": str(exc)}), 500

    return app
