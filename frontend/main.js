const { useState, useEffect, useRef } = React;

function App() {

  const PAGE_SIZE = 50;
  const [books, setBooks] = useState([]);
  const [selectedBook, setSelectedBook] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [loadingBooks, setLoadingBooks] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [offset, setOffset] = useState(0);
  const [allLoaded, setAllLoaded] = useState(false);
  const [isCoverOpen, setIsCoverOpen] = useState(false);
  const [showWarning, setShowWarning] = useState(false);
  const [csrfToken, setCsrfToken] = useState(null);

  const searchTimeoutRef = useRef(null);

  // Show warning modal on first visit and fetch CSRF token
  useEffect(() => {
    fetch('/api/csrf-token')
      .then(res => res.json())
      .then(data => setCsrfToken(data.csrf_token))
      .catch(() => setError("Could not initialize app security. Please refresh the page."));
      
    if (!localStorage.getItem("llm_warning_shown")) {
      setShowWarning(true);
    }
  }, []);

  function closeWarning() {
    setShowWarning(false);
    localStorage.setItem("llm_warning_shown", "1");
  }

  // Preload large cover image when selectedBook changes
  useEffect(() => {
    if (selectedBook) {
      const img = new Image();
      img.src = `/api/cover/${selectedBook.id}.jpg`;
      img.onerror = () => { img.src = "/placeholder_cover.png"; };
    }
    setIsCoverOpen(false); // close modal when book changes
  }, [selectedBook]);

  // Close modal on ESC key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && isCoverOpen) {
        setIsCoverOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isCoverOpen]);

  // Fetch books - either normal listing or search, with pagination
  const fetchBooks = (nextOffset = 0, query = "") => {
    if (nextOffset === 0) {
      setLoadingBooks(true);
      setAllLoaded(false);
      setBooks([]);
      setOffset(0);
    } else {
      setLoadingMore(true);
    }

    let url = "";
    if (query.trim() === "") {
      url = `/api/books?limit=${PAGE_SIZE}&offset=${nextOffset}`;
    } else {
      url = `/api/search?q=${encodeURIComponent(query)}&limit=${PAGE_SIZE}&offset=${nextOffset}`;
    }

    fetch(url)
      .then(res => res.json())
      .then(data => {
        if (!data.books || data.books.length === 0) {
          setAllLoaded(true);
        } else {
          setBooks(prev => (nextOffset === 0 ? data.books : [...prev, ...data.books]));
          setOffset(nextOffset + PAGE_SIZE);
        }
        setLoadingBooks(false);
        setLoadingMore(false);
      })
      .catch(() => {
        setError("Failed to load books");
        setLoadingBooks(false);
        setLoadingMore(false);
      });
  };

  // Initial load
  useEffect(() => {
    fetchBooks(0, "");
  }, []);

  // Debounce search input and fetch accordingly
  useEffect(() => {
    setError(null);
    setSelectedBook(null);
    setRecommendations([]);
    setAllLoaded(false);
    setIsCoverOpen(false);

    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    searchTimeoutRef.current = setTimeout(() => {
      fetchBooks(0, searchTerm);
    }, 400);

    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [searchTerm]);

  function selectBook(book) {
    setSelectedBook(null);
    setRecommendations([]);
    setError(null);
    setIsCoverOpen(false);

    fetch(`/api/book/${book.id}`)
      .then(res => {
        if (!res.ok) throw new Error("Book not found");
        return res.json();
      })
      .then(data => setSelectedBook(data))
      .catch(() => setError("Failed to load book details"));
  }

  function getRecommendations() {
    if (!selectedBook || !csrfToken) return;
    setLoadingRecs(true);
    setRecommendations([]);
    setError(null);

    fetch("/api/recommend", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": csrfToken
      },
      body: JSON.stringify({ book_id: selectedBook.id }),
    })
      .then(res => {
        if (!res.ok) {
          return res.json().then(err => { throw new Error(err.detail || "Failed to get recommendations") });
        }
        return res.json();
      })
      .then(data => {
        setRecommendations(data.result || []);
        setLoadingRecs(false);
      })
      .catch((err) => {
        setError(err.message);
        setLoadingRecs(false);
      });
  }

  return (
    <>
      {showWarning && (
        <div className="modal-overlay" style={{zIndex: 10000}}>
          <div className="llm-warning-modal" onClick={e => e.stopPropagation()}>
            <h2 style={{color: '#c62828', marginTop: 0}}>PAY ATTENTION</h2>
            <p style={{fontWeight: 500, fontSize: '1.1rem', margin: '1.5em 0'}}>
              LLMs can hallucinate and make mistakes. Please verify important informations.
            </p>
            <button className="button" onClick={closeWarning} style={{marginTop: '1em'}}>OK, I understand</button>
          </div>
        </div>
      )}
      <div className="app" style={showWarning ? {filter: 'blur(2px)', pointerEvents: 'none', userSelect: 'none'} : {}}>
        {/* ...existing code... */}
        <header className="header">
          <h1>📚 Bookseerr</h1>
        </header>
        <main className="main">
          {/* ...existing code... */}
          <section className="sidebar">
            {/* ...existing code... */}
            <input
              type="search"
              placeholder="Search books by title or author..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="search-box"
            />
            {loadingBooks && <p className="info">Loading books...</p>}
            {error && <p className="error">{error}</p>}
            <ul className="book-list">
              {books.length === 0 && !loadingBooks && <p className="info">No books found.</p>}
              {books.map(book => (
                <li
                  key={book.id}
                  onClick={() => selectBook(book)}
                  className={`book-item${selectedBook?.id === book.id ? ' selected' : ''}`}
                  style={{ display: "flex", alignItems: "center", gap: "10px" }}
                >
                  <img
                    src={`/api/cover/${book.id}.jpg`}
                    alt={`${book.title} cover`}
                    className="book-cover"
                    onError={e => { e.target.src = "/placeholder_cover.png"; }}
                  />
                  <div>
                    <strong>{book.title}</strong> <br />
                    <small>{book.authors}</small>
                  </div>
                </li>
              ))}
            </ul>
            {!allLoaded && !loadingBooks && (
              <button
                className="load-more-button"
                onClick={() => fetchBooks(offset, searchTerm)}
                disabled={loadingMore}
              >
                {loadingMore ? "Loading more..." : "Load More"}
              </button>
            )}
          </section>
          <section className="content">
            <h2 className="section-title">
              {selectedBook ? "Book Details" : "Select a book"}
            </h2>
            {!selectedBook && <p className="info">Click a book on the left to see details here.</p>}
            {selectedBook && (
              <>
                <div className="details-flex">
                  <div className="cover-center">
                    <img
                      src={`/api/cover/${selectedBook.id}.jpg`}
                      alt={`${selectedBook.title} cover`}
                      className="cover-large"
                      onClick={() => setIsCoverOpen(true)}
                      onError={e => { e.target.src = "/placeholder_cover.png"; }}
                    />
                    <small className="cover-hint">
                      Click to enlarge
                    </small>
                  </div>
                  <div className="book-details">
                    <p><strong>Title:</strong> {selectedBook.title}</p>
                    <p><strong>Authors:</strong> {selectedBook.authors}</p>
                    <p><strong>Tags:</strong> {selectedBook.tags || "None"}</p>
                    <p><strong>ISBN:</strong> {selectedBook.isbn || "N/A"}</p>
                    <button
                      onClick={getRecommendations}
                      disabled={loadingRecs}
                      className="button"
                    >
                      {loadingRecs ? "Loading recommendations..." : "Get Recommendations"}
                    </button>
                  </div>
                </div>
                {recommendations.length > 0 && (
                  <div className="recommendations-section">
                    <h3>Recommendations</h3>
                    <ul className="recommendations-list">
                      {recommendations.map((rec, i) => (
                        <li
                          key={i}
                          className="recommendation-item"
                          style={{ display: "flex", gap: "10px", alignItems: "center" }}
                        >
                          <img
                            src={`/api/cover/${rec.id}.jpg`}
                            alt={`${rec.title} cover`}
                            className="book-cover"
                            onError={e => { e.target.src = "/placeholder_cover.png"; }}
                          />
                          <div>
                            <strong>{rec.title}</strong> — {rec.authors}
                            <br />
                            <em className="rec-reason">{rec.reason}</em>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {isCoverOpen && (
                  <div
                    onClick={() => setIsCoverOpen(false)}
                    className="modal-overlay"
                  >
                    <img
                      src={`/api/cover/${selectedBook.id}.jpg`}
                      alt="Large book cover"
                      className="modal-image"
                      onClick={e => e.stopPropagation()}
                      onError={e => { e.target.src = "/placeholder_cover.png"; }}
                    />
                  </div>
                )}
              </>
            )}
          </section>
        </main>
      </div>
    </>
  );
}



ReactDOM.createRoot(document.getElementById("root")).render(<App />);
