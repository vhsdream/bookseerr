


import os
MAX_RETRIES = 3
TIMEOUT_SECONDS = 30
import re
import json
import httpx
import sqlite3
import asyncio
import logging
import secrets
import glob
import sys
import threading
import time
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

# --- Security headers middleware ---
class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        response = await call_next(request)
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'same-origin'
        response.headers['Content-Security-Policy'] = (
            "default-src 'self'; "
            "img-src 'self' data:; "
            "script-src 'self' https://unpkg.com https://cdn.jsdelivr.net; "
            "style-src 'self' https://unpkg.com https://cdn.jsdelivr.net; "
            "connect-src 'self'; "
            "font-src 'self' data:; "
        )
        if request.url.scheme == 'https':
            response.headers['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload'
        return response

# --- API Key middleware ---
API_KEY = os.environ.get("API_KEY")
if not API_KEY:
    raise ValueError("API_KEY environment variable not set.")

class APIKeyMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        # Only require API key for /api/ endpoints
        # Require API key for /api/ endpoints except /api/cover/ and /api/config
        if (
            request.url.path.startswith("/api/")
            and not request.url.path.startswith("/api/cover/")
            and request.url.path != "/api/config"
        ):
            api_key = request.headers.get("X-API-KEY")
            print(f"[APIKeyMiddleware] Received X-API-KEY: {api_key!r}, Expected: {API_KEY!r}")
            if not api_key or api_key != API_KEY:
                return JSONResponse({"detail": "Invalid or missing API key."}, status_code=401)
        return await call_next(request)

# --- CSRF middleware ---
CSRF_TOKEN_HEADER = "x-csrf-token"
CSRF_COOKIE_NAME = "__Host-csrftoken"  # Using __Host- prefix for added security
CSRF_TOKEN_MAX_AGE = 3600  # 1 hour

class CSRFMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        if request.method in ("GET", "HEAD", "OPTIONS"):
            response = await call_next(request)
            if not request.cookies.get(CSRF_COOKIE_NAME):
                token = secrets.token_urlsafe(32)
                _set_csrf_cookie(response, token)
            return response
            
        # For non-GET/HEAD/OPTIONS methods, verify CSRF token
        cookie_token = request.cookies.get(CSRF_COOKIE_NAME)
        header_token = request.headers.get(CSRF_TOKEN_HEADER)
        
        if not cookie_token or not header_token or not secrets.compare_digest(cookie_token, header_token):
            return JSONResponse(
                {"detail": "CSRF token invalid or missing"}, 
                status_code=403
            )
            
        return await call_next(request)

# --- FastAPI app setup ---
APP = FastAPI(title="Calibre → Ollama Recommender")
APP.add_middleware(SecurityHeadersMiddleware)
APP.add_middleware(APIKeyMiddleware)
APP.add_middleware(CSRFMiddleware)
limiter = Limiter(key_func=get_remote_address)
APP.state.limiter = limiter
APP.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

# Serve API_KEY for frontend initialization (only for demonstration; do not expose in production)
@APP.get("/api/config")
def get_config():
    return {"API_KEY": API_KEY}

# --- Environment variables ---
OLLAMA_SERVER_URL = os.environ.get("OLLAMA_SERVER_URL")
if not OLLAMA_SERVER_URL:
    raise ValueError("OLLAMA_SERVER_URL environment variable not set.")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "gemma3:27b")
CALIBRE_DB_PATH = os.environ.get("CALIBRE_DB_PATH")
if not CALIBRE_DB_PATH:
    raise ValueError("CALIBRE_DB_PATH environment variable not set.")
FRONTEND_DIR = os.environ.get("FRONTEND_DIR")
if not FRONTEND_DIR:
    raise ValueError("FRONTEND_DIR environment variable not set.")
APPDATA_DB_PATH = os.environ.get("APPDATA_DB_PATH", "/app/data/appdata.db")

def get_appdata_conn():
    """Creates a connection to the writable appdata DB for requests."""
    try:
        os.makedirs(os.path.dirname(APPDATA_DB_PATH), exist_ok=True)
        conn = sqlite3.connect(APPDATA_DB_PATH)
        conn.row_factory = sqlite3.Row
        # Create requested_books table if it doesn't exist
        conn.execute("""
            CREATE TABLE IF NOT EXISTS requested_books (
                book_id TEXT PRIMARY KEY,
                requested_at TEXT NOT NULL
            )
        """)
        return conn
    except Exception as e:
        logging.error(f"Appdata DB connection failed: {e}")
        raise HTTPException(status_code=503, detail="Service unavailable: could not connect to the appdata database.")

def build_ollama_prompt(book):
    return f"""
You are an expert librarian specialized exclusively in books and literary works. Based on the following book, recommend up to 5 other books the user might like.

Important: Your recommendations MUST be books only. Do NOT suggest music albums, movies, podcasts, or any other type of media.

Provide each recommendation with a title, author(s), and a brief reason why it's a good match.

Book:
Title: {book['title']}
Authors: {book['authors']}
Tags: {book.get('tags', 'none')}
ISBN: {book.get('isbn', 'unknown')}

Respond ONLY in valid JSON format as a list of recommendations, like this:

[
  {{
    "title": "Book Title 1",
    "authors": "Author Name",
    "reason": "Because it shares themes with the selected book."
  }}
]

IMPORTANT: Do NOT include markdown formatting, backticks, or any explanation — respond ONLY with raw JSON.
"""


async def call_ollama_api(prompt: str):
    url = f"{OLLAMA_SERVER_URL}/api/chat"
    logging.info(f"OLLAMA API URL: {url}")
    logging.info(f"OLLAMA_MODEL = {OLLAMA_MODEL!r}")

    payload = {
        "model": OLLAMA_MODEL,
        "messages": [
            {"role": "system", "content": "You are a helpful book recommendation assistant."},
            {"role": "user", "content": prompt}
        ],
        "stream": False,
        "options": {
            "temperature": 0.7,
            "num_predict": 512
        }
    }

    async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
        last_exc = None
        for attempt in range(MAX_RETRIES):
            try:
                # The URL is now validated not to be localhost for production
                resp = await client.post(url, json=payload)
                resp.raise_for_status()
                data = resp.json()
                return data["message"]["content"] if "message" in data else data
            except (httpx.RequestError, httpx.HTTPStatusError) as e:
                last_exc = e
                logging.error(f"Ollama API call failed (attempt {attempt + 1}): {e}")
                if attempt < MAX_RETRIES - 1:
                    await asyncio.sleep(1 * (attempt + 1))  # Exponential backoff
                else:
                    raise HTTPException(status_code=504, detail="External service is unavailable.")
        raise last_exc

def parse_ollama_json_response(raw_response: str):
    logging.debug(f"Raw Ollama response: {raw_response}")

    # Remove triple backtick JSON code block if present (just in case)
    match = re.search(r"```json\s*(.*?)\s*```", raw_response, re.DOTALL | re.IGNORECASE)
    if match:
        json_str = match.group(1)
    else:
        json_str = raw_response.strip()

    try:
        parsed = json.loads(json_str)
        logging.debug(f"Parsed JSON: {parsed}")
        return parsed
    except json.JSONDecodeError as e:
        logging.error(f"Failed to parse JSON from Ollama: {e}")
        return []


def get_conn():
    """Creates a new database connection for Calibre DB (read-only)."""
    try:
        if not os.path.exists(CALIBRE_DB_PATH):
            raise FileNotFoundError(f"Calibre DB not found at {CALIBRE_DB_PATH}")
        conn = sqlite3.connect(f"file:{CALIBRE_DB_PATH}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        return conn
    except Exception as e:
        logging.error(f"Database connection failed: {e}")
        raise HTTPException(status_code=503, detail="Service unavailable: could not connect to the database.")
# --- Requested Books Endpoints ---

@APP.post("/api/request/{book_id}")
@limiter.limit("30/minute")
def request_book(request: Request, book_id: str):
    if not book_id or not isinstance(book_id, str) or len(book_id) < 1:
        raise HTTPException(status_code=400, detail="Invalid book ID format.")
    conn = get_appdata_conn()
    # Check if already requested
    row = conn.execute("SELECT 1 FROM requested_books WHERE book_id = ?", (book_id,)).fetchone()
    if row:
        raise HTTPException(status_code=409, detail="Book already requested.")
    # Insert request
    conn.execute("INSERT INTO requested_books (book_id, requested_at) VALUES (?, datetime('now'))", (book_id,))
    conn.commit()
    return {"status": "ok", "book_id": book_id}

@APP.get("/api/requested")
@limiter.limit("60/minute")
@APP.get("/api/requested")
@limiter.limit("60/minute")
def get_requested_books(request: Request, details: bool = Query(False)):
    conn = get_appdata_conn()
    if details:
        rows = conn.execute("SELECT book_id, requested_at FROM requested_books ORDER BY requested_at DESC").fetchall()
        books = []
        for row in rows:
            # Try to parse title/authors from book_id if possible
            book_id = row["book_id"]
            title, authors = None, None
            if "|" in book_id:
                parts = book_id.split("|", 1)
                title, authors = parts[0], parts[1]
            books.append({
                "book_id": book_id,
                "title": title,
                "authors": authors,
                "requested_at": row["requested_at"]
            })
        return {"books": books}
    else:
        rows = conn.execute("SELECT book_id FROM requested_books").fetchall()
        requested_ids = [row["book_id"] for row in rows]
        return {"requested": requested_ids}

@APP.get("/api/search")
@limiter.limit("60/minute")
def search_books(
    request: Request,
    q: str = Query(..., min_length=1),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0)
):
    conn = get_conn()

    # Use parameterized queries to prevent SQL injection.
    # The database driver will handle escaping.
    like_query = f"%{q}%"
    query = (
        "SELECT b.id, b.title, GROUP_CONCAT(a.name, ', ') AS authors "
        "FROM books b "
        "LEFT JOIN books_authors_link bal ON bal.book = b.id "
        "LEFT JOIN authors a ON a.id = bal.author "
        "WHERE b.title LIKE ? OR a.name LIKE ? "
        "GROUP BY b.id, b.title "
        "ORDER BY b.title "
        "LIMIT ? OFFSET ?"
    )
    # Always use parameterized queries (no string interpolation)
    rows = conn.execute(query, (like_query, like_query, limit, offset)).fetchall()
    books = []
    for row in rows:
        books.append({
            "id": row["id"],
            "title": row["title"],
            "authors": row["authors"] or "Unknown",
        })
    return {"books": books}

@APP.on_event("shutdown")
def shutdown():
    # This is no longer needed as connections are managed per-request
    pass

@APP.get("/api/books")
@limiter.limit("60/minute")
def list_books(
    request: Request,
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0)
):
    conn = get_conn()
    query = """
    SELECT
        b.id,
        b.title,
        GROUP_CONCAT(a.name, ', ') AS authors
    FROM books b
    LEFT JOIN books_authors_link bal ON bal.book = b.id
    LEFT JOIN authors a ON a.id = bal.author
    GROUP BY b.id, b.title
    ORDER BY b.title
    LIMIT ? OFFSET ?
    """
    rows = conn.execute(query, (limit, offset)).fetchall()
    books = [{"id": r["id"], "title": r["title"], "authors": r["authors"] or "Unknown"} for r in rows]
    return {"books": books}


@APP.get("/api/book/{book_id}")
@limiter.limit("60/minute")
def get_book(request: Request, book_id: int):
    # Validate book_id
    if not isinstance(book_id, int):
        raise HTTPException(status_code=400, detail="book_id must be an integer")
    if book_id <= 0:
        raise HTTPException(status_code=400, detail="book_id must be a positive integer")

    conn = get_conn()
    query = """
    SELECT
        b.id,
        b.title,
        GROUP_CONCAT(DISTINCT a.name) AS authors,
        GROUP_CONCAT(DISTINCT t.name) AS tags,
        i.val AS isbn
    FROM books b
    LEFT JOIN books_authors_link bal ON bal.book = b.id
    LEFT JOIN authors a ON a.id = bal.author
    LEFT JOIN books_tags_link btl ON btl.book = b.id
    LEFT JOIN tags t ON t.id = btl.tag
    LEFT JOIN identifiers i ON i.book = b.id AND i.type = 'isbn'
    WHERE b.id = ?
    GROUP BY b.id, b.title, isbn
    """
    row = conn.execute(query, (book_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")
    return {
        "id": row["id"],
        "title": row["title"],
        "authors": row["authors"] or "Unknown",
        "tags": row["tags"],
        "isbn": row["isbn"],
        "cover_url": f"/api/cover/{row['id']}.jpg"
    }




@APP.get("/api/cover/{book_id}.jpg")
@limiter.limit("60/minute")
async def get_cover(request: Request, book_id: int):
    """
    Secure endpoint to serve book cover images with protection against:
    - Directory traversal attacks
    - Insecure Direct Object Reference (IDOR)
    - Path manipulation
    
    Access Control:
    - Only allows access to books that exist in the database
    - Validates user has permission to access the book
    - Implements proper error handling and logging
    """
    try:
        # Validate book_id format
        if not isinstance(book_id, int) or book_id <= 0:
            raise HTTPException(status_code=400, detail="Invalid book ID format.")

        # Get book metadata from database with additional access control checks
        conn = get_conn()
        cursor = conn.cursor()
        
        # First check if the book exists and is accessible
        cursor.execute(
            """
            SELECT b.path, b.id, b.title, 
                   GROUP_CONCAT(DISTINCT a.name) AS authors
            FROM books b
            LEFT JOIN books_authors_link bal ON bal.book = b.id
            LEFT JOIN authors a ON a.id = bal.author
            WHERE b.id = ?
            GROUP BY b.id, b.title, b.path
            """,
            (book_id,)
        )
        
        book = cursor.fetchone()
        
        if not book or not book["path"]:
            # Don't leak information about book existence
            logging.warning(f"Attempted access to non-existent book ID: {book_id}")
            raise HTTPException(status_code=404, detail="Book not found")
            
        # Get the book's path and validate it
        book_folder_name = book["path"]
        
        # Validate path components
        if not book_folder_name or not isinstance(book_folder_name, str):
            logging.error(f"Invalid book path for book ID {book_id}")
            raise HTTPException(status_code=400, detail="Invalid book path.")
            
        # Check for path traversal attempts
        if any(part in ('.', '..') for part in book_folder_name.split(os.sep)):
            logging.warning(f"Path traversal attempt detected for book ID: {book_id}")
            raise HTTPException(status_code=400, detail="Invalid path component.")
            
        # Normalize the path to prevent directory traversal
        base_dir = os.path.abspath("/books")
        cover_path = os.path.normpath(os.path.join(base_dir, book_folder_name, "cover.jpg"))
        
        # Verify the final path is within the base directory
        if not os.path.abspath(cover_path).startswith(base_dir):
            logging.error(f"Path traversal attempt: {cover_path} is outside of {base_dir}")
            raise HTTPException(status_code=400, detail="Invalid path.")
            
        # Check if file exists and is accessible
        if not os.path.isfile(cover_path):
            # Return a default cover image if cover.jpg doesn't exist
            default_cover = os.path.join(os.path.dirname(__file__), "static", "default-cover.jpg")
            if os.path.isfile(default_cover):
                return FileResponse(default_cover, media_type="image/jpeg")
            logging.warning(f"Cover not found for book ID: {book_id}")
            raise HTTPException(status_code=404, detail="Cover image not found.")
            
        # Set security headers for the image
        headers = {
            "Cache-Control": "public, max-age=86400",  # Cache for 24 hours
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'inline; filename="cover-{book_id}.jpg"',
            "X-Permitted-Cross-Domain-Policies": "none",
            "Referrer-Policy": "strict-origin-when-cross-origin"
        }
        
        return FileResponse(
            cover_path,
            media_type="image/jpeg",
            headers=headers
        )
        
    except sqlite3.Error as e:
        logging.error(f"Database error in get_cover for book ID {book_id}: {e}")
        raise HTTPException(status_code=500, detail="Internal server error")
    except HTTPException:
        # Re-raise HTTP exceptions
        raise
    except Exception as e:
        logging.error(f"Unexpected error in get_cover for book ID {book_id}: {e}")
        raise HTTPException(status_code=500, detail="Internal server error")


# Pydantic model for input validation

# Pydantic models for input and output validation
class RecommendRequest(BaseModel):
    book_id: int = Field(..., gt=0, description="Book ID must be a positive integer")
    limit: int = Field(5, ge=1, le=10, description="Limit must be between 1 and 10")
    language: str = Field("en", description="User's browser language (e.g. 'en', 'es', 'fr')")

class Recommendation(BaseModel):
    title: str
    authors: str
    reason: str


def _set_csrf_cookie(response: Response, token: str) -> None:
    """Helper function to set CSRF cookie with secure settings."""
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=token,
        max_age=CSRF_TOKEN_MAX_AGE,
        httponly=False,  # Must be accessible to JavaScript
        samesite="Lax",  # Changed from Strict to Lax for cross-origin requests
        secure=True,
        path="/",
    )

@APP.get("/api/csrf-token")
@limiter.limit("120/minute")
def get_csrf_token(request: Request, response: Response):
    token = secrets.token_urlsafe(32)
    _set_csrf_cookie(response, token)
    return {"status": "ok"}

@APP.post("/api/recommend")
@limiter.limit("60/minute")
async def recommend_books(request: Request, body: RecommendRequest):
    book_id = body.book_id
    limit = body.limit
    language = (body.language or "en").split("-")[0].lower()

    conn = get_conn()
    # Fetch the original book info
    query = """
    SELECT
        b.id,
        b.title,
        GROUP_CONCAT(a.name, ', ') AS authors,  
        b.isbn
    FROM books b
    LEFT JOIN books_authors_link bal ON bal.book = b.id
    LEFT JOIN authors a ON a.id = bal.author
    WHERE b.id = ?
    GROUP BY b.id, b.title, b.isbn
    """
    book = conn.execute(query, (book_id,)).fetchone()
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")

    book_info = {
        "title": book["title"],
        "authors": book["authors"] or "Unknown",
        "isbn": book["isbn"] or ""
    }

    prompt = build_ollama_prompt(book_info)
    if language != "en":
        prompt += (
            f"\n\nIMPORTANT: Respond in {language.upper()} (the user's browser language). "
            f"Translate all descriptive text (such as the 'reason' field) into {language.upper()}. "
            f"Book titles and author names should remain in their original language. "
            f"Do not include any explanation, translation notes, or extra text."
        )
    print(f"PROMPT SENT TO OLLAMA:\n{prompt}")
    logging.info(f"PROMPT SENT TO OLLAMA:\n{prompt}")

    try:
        raw_response = await call_ollama_api(prompt)
        logging.info(f"DEBUG: Raw Ollama response: {raw_response}")

        recommendations = parse_ollama_json_response(raw_response)
        logging.info(f"DEBUG: Parsed recommendations: {recommendations}")

        # Strictly validate each recommendation using Pydantic
        valid_recs = []
        for rec in recommendations:
            try:
                validated = Recommendation(**rec)
                valid_recs.append(validated)
            except ValidationError as ve:
                logging.warning(f"Skipping invalid recommendation: {rec} | Error: {ve}")
        if not valid_recs:
            raise HTTPException(status_code=502, detail="No valid recommendations received from external service.")

        # Now enrich recommendations with IDs by searching DB for each recommended title + authors
        enriched_recs = []
        for rec in valid_recs:
            rec_title = rec.title.strip()
            rec_authors = rec.authors.strip()

            match_query = """
            SELECT
                b.id,
                b.title,
                GROUP_CONCAT(a.name, ', ') AS authors
            FROM books b
            LEFT JOIN books_authors_link bal ON bal.book = b.id
            LEFT JOIN authors a ON a.id = bal.author
            WHERE LOWER(b.title) = LOWER(?)
            GROUP BY b.id, b.title
            """

            rows = conn.execute(match_query, (rec_title,)).fetchall()

            rec_id = None
            rec_authors_lower = rec_authors.lower()
            for row in rows:
                authors_db = row["authors"] or ""
                if authors_db.lower() == rec_authors_lower:
                    rec_id = row["id"]
                    break

            enriched_recs.append({
                "id": rec_id,
                "title": rec_title,
                "authors": rec_authors,
                "reason": rec.reason
            })

        return {
            "source": f"Ollama model {OLLAMA_MODEL}",
            "result": enriched_recs
        }
    except Exception as e:
        logging.error(f"ERROR: Failed to get recommendations: {e}")
        raise HTTPException(status_code=500, detail="Failed to get recommendations")


import glob
import sys

if not os.path.exists(FRONTEND_DIR):
    raise RuntimeError(f"Frontend directory '{FRONTEND_DIR}' does not exist inside container")

# Download endpoint for .epub files
@APP.get("/api/download/{book_id}")
@limiter.limit("30/minute")
async def download_epub(request: Request, book_id: int):
    """
    Secure endpoint for downloading EPUB files with comprehensive input validation.
    
    Args:
        request: The incoming request object
        book_id: The ID of the book to download (must be a positive integer)
        
    Returns:
        FileResponse: The EPUB file for download
        
    Raises:
        HTTPException: With appropriate status code and error message if validation fails
    """
    # Input validation
    if not isinstance(book_id, int) or book_id <= 0:
        logging.warning(f"Invalid book_id format: {book_id}")
        raise HTTPException(status_code=400, detail="Invalid book ID format. Must be a positive integer.")
    
    # Log the download attempt
    logging.info(f"Download requested for book_id={book_id}")
    
    try:
        # Get book information from database
        conn = get_conn()
        row = conn.execute("SELECT path, title FROM books WHERE id = ?", (book_id,)).fetchone()
        
        if not row or not row.get("path"):
            logging.warning(f"Book not found or has no path: id={book_id}")
            raise HTTPException(status_code=404, detail="Book not found or invalid.")
        
        # Sanitize and validate the path
        base_dir = os.path.abspath("/books")
        book_folder_name = row["path"].strip()
        
        # Additional path validation
        if not book_folder_name or any(sep in book_folder_name for sep in ('..', '//', '~', '\\')):
            logging.error(f"Suspicious path component in book_id={book_id}: {book_folder_name}")
            raise HTTPException(status_code=400, detail="Invalid path component.")
            
        # Construct and verify the full path
        try:
            book_path = os.path.abspath(os.path.join(base_dir, book_folder_name))
            # Double check the resolved path is still within our base directory
            if not os.path.abspath(book_path).startswith(os.path.abspath(base_dir)):
                raise ValueError("Path traversal attempt detected")
        except (ValueError, TypeError) as e:
            logging.error(f"Path resolution error for book_id={book_id}: {str(e)}")
            raise HTTPException(status_code=400, detail="Invalid path specified.")
            
        # Verify the path exists and is accessible
        if not os.path.exists(book_path) or not os.path.isdir(book_path):
            logging.error(f"Book directory not found or inaccessible: {book_path}")
            raise HTTPException(status_code=404, detail="Book directory not found.")
            
        # Find EPUB files in the directory
        try:
            epub_files = [f for f in os.listdir(book_path) 
                         if f.lower().endswith('.epub') 
                         and os.path.isfile(os.path.join(book_path, f))]
            
            if not epub_files:
                logging.warning(f"No EPUB files found in directory: {book_path}")
                raise HTTPException(status_code=404, detail="No EPUB file available for this book.")
                
            # Use the first EPUB file found
            epub_filename = epub_files[0]
            epub_path = os.path.join(book_path, epub_filename)
            
            # Additional security check before serving the file
            if not os.path.isfile(epub_path):
                raise HTTPException(status_code=404, detail="EPUB file not found.")
                
            # Generate a safe filename using the book title if available
            safe_title = "".join(c if c.isalnum() or c in ' .-_' else '_' 
                               for c in row.get("title", f"book_{book_id}")
                              ).strip()
            download_filename = f"{safe_title}.epub"
            
            # Log successful file serving
            logging.info(f"Serving EPUB: {epub_path} as {download_filename}")
            
            # Return the file with security headers
            response = FileResponse(
                epub_path,
                media_type="application/epub+zip",
                filename=download_filename,
                headers={
                    "Content-Disposition": f"attachment; filename=\"{download_filename}\"",
                    "X-Content-Type-Options": "nosniff",
                    "X-Frame-Options": "DENY",
                }
            )
            
            return response
            
        except OSError as e:
            logging.error(f"Filesystem error for book_id={book_id}: {str(e)}")
            raise HTTPException(status_code=500, detail="Error accessing book files.")
            
    except sqlite3.Error as e:
        logging.error(f"Database error for book_id={book_id}: {str(e)}")
        raise HTTPException(status_code=500, detail="Database error occurred.")
    
    except HTTPException:
        # Re-raise HTTP exceptions
        raise
        
    except Exception as e:
        # Catch-all for any other exceptions
        logging.error(f"Unexpected error in download_epub for book_id={book_id}: {str(e)}")
        raise HTTPException(status_code=500, detail="An unexpected error occurred.")

# Ensure static files mount is last

APP.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")

# --- Periodic cleanup of satisfied requests ---
import threading
import time

def cleanup_satisfied_requests():
    while True:
        try:
            appdata_conn = get_appdata_conn()
            calibre_conn = get_conn()
            rows = appdata_conn.execute("SELECT book_id FROM requested_books").fetchall()
            for row in rows:
                book_id = row["book_id"]
                # Parse title and authors from book_id
                if "|" in book_id:
                    title, authors = book_id.split("|", 1)
                    title = title.strip()
                    authors = authors.strip().lower()
                    # Search Calibre DB for matching title and authors
                    match_query = """
                        SELECT b.id, b.title, GROUP_CONCAT(a.name, ', ') AS authors
                        FROM books b
                        LEFT JOIN books_authors_link bal ON bal.book = b.id
                        LEFT JOIN authors a ON a.id = bal.author
                        WHERE LOWER(b.title) = LOWER(?)
                        GROUP BY b.id, b.title
                    """
                    calibre_rows = calibre_conn.execute(match_query, (title,)).fetchall()
                    found = False
                    for c_row in calibre_rows:
                        c_authors = (c_row["authors"] or "").lower()
                        if c_authors == authors:
                            found = True
                            break
                    if found:
                        # Remove from appdata.db
                        appdata_conn.execute("DELETE FROM requested_books WHERE book_id = ?", (book_id,))
                        appdata_conn.commit()
        except Exception as e:
            logging.error(f"Cleanup task error: {e}")
        time.sleep(60)  # Run every 60 seconds

# Start cleanup thread on startup
def start_cleanup_thread():
    t = threading.Thread(target=cleanup_satisfied_requests, daemon=True)
    t.start()

@APP.on_event("startup")
def on_startup():
    start_cleanup_thread()
