import os


DB_CONFIG = {
    "dbname": os.getenv("KAG_DB_NAME", "KAG_FCM"),
    "user": os.getenv("KAG_DB_USER", "postgres"),
    "password": os.getenv("KAG_DB_PASSWORD", "Hello@@HPE2025"),
    "host": os.getenv("KAG_DB_HOST", "localhost"),
    "port": int(os.getenv("KAG_DB_PORT", "5432")),
}

API_HOST = os.getenv("KAG_API_HOST", "0.0.0.0")
API_PORT = int(os.getenv("KAG_API_PORT", "5001"))

RISK_PRIORITY = {"High": 3, "Medium": 2, "Low": 1}
