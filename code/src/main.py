import os
import sqlite3
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from api.routes import router as verification_router


app = FastAPI(title="CodeITOn App")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DB_PATH = os.getenv("DATABASE_PATH", "/tmp/app.db")


app.include_router(verification_router)


@app.get("/api/health")
def health():
    return {"status": "ok", "sqlite_version": sqlite3.sqlite_version}


# Serve built React frontend in production/Docker if dist exists
FRONTEND_DIST = Path(__file__).parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="static")
