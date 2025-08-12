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

  const searchTimeoutRef = useRef(null);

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
    if (!selectedBook) return;
    setLoadingRecs(true);
    setRecommendations([]);
    setError(null);

    fetch("/api/recommend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ book_id: selectedBook.id }),
    })
      .then(res => res.json())
      .then(data => {
        if (data.error) throw new Error(data.error);
        setRecommendations(data.result || []);
        setLoadingRecs(false);
      })
      .catch(() => {
        setError("Failed to get recommendations");
        setLoadingRecs(false);
      });
  }

  return (
    <div style={styles.app}>
      <header style={styles.header}>
        <h1 style={{ margin: 0, color: "#fff" }}>📚 Bookseerr</h1>
      </header>

      <main style={styles.main}>
        <section style={styles.sidebar}>
          <input
            type="search"
            placeholder="Search books by title or author..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            style={styles.searchBox}
          />

          {loadingBooks && <p style={styles.info}>Loading books...</p>}
          {error && <p style={styles.error}>{error}</p>}

          <ul style={styles.bookList}>
            {books.length === 0 && !loadingBooks && <p style={styles.info}>No books found.</p>}
            {books.map(book => (
              <li
                key={book.id}
                onClick={() => selectBook(book)}
                style={{
                  ...styles.bookItem,
                  ...(selectedBook?.id === book.id ? styles.bookItemSelected : {}),
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                <img
                  src={`/api/cover/${book.id}.jpg`}
                  alt={`${book.title} cover`}
                  style={{ width: 40, height: 60, objectFit: "cover", borderRadius: 4 }}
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
              style={styles.loadMoreButton}
              onClick={() => fetchBooks(offset, searchTerm)}
              disabled={loadingMore}
            >
              {loadingMore ? "Loading more..." : "Load More"}
            </button>
          )}
        </section>

        <section style={styles.content}>
          <h2 style={{ borderBottom: "2px solid #6a8caf", paddingBottom: "0.5rem" }}>
            {selectedBook ? "Book Details" : "Select a book"}
          </h2>

          {!selectedBook && <p style={styles.info}>Click a book on the left to see details here.</p>}

          {selectedBook && (
            <>
              <div style={{ display: "flex", gap: "20px", alignItems: "flex-start" }}>
                <div style={{ textAlign: "center" }}>
                  <img
                    src={`/api/cover/${selectedBook.id}.jpg`}
                    alt={`${selectedBook.title} cover`}
                    style={{ width: 120, height: 180, objectFit: "cover", borderRadius: 4, cursor: "pointer", transition: "transform 0.3s" }}
                    onClick={() => setIsCoverOpen(true)}
                    onError={e => { e.target.src = "/placeholder_cover.png"; }}
                    onMouseEnter={e => e.currentTarget.style.transform = "scale(1.05)"}
                    onMouseLeave={e => e.currentTarget.style.transform = "scale(1)"}
                  />
                  <small style={{ display: "block", marginTop: 6, color: "#555", fontStyle: "italic" }}>
                    Click to enlarge
                  </small>
                </div>
                <div style={styles.bookDetails}>
                  <p><strong>Title:</strong> {selectedBook.title}</p>
                  <p><strong>Authors:</strong> {selectedBook.authors}</p>
                  <p><strong>Tags:</strong> {selectedBook.tags || "None"}</p>
                  <p><strong>ISBN:</strong> {selectedBook.isbn || "N/A"}</p>

                  <button
                    onClick={getRecommendations}
                    disabled={loadingRecs}
                    style={styles.button}
                  >
                    {loadingRecs ? "Loading recommendations..." : "Get Recommendations"}
                  </button>
                </div>
              </div>

              {recommendations.length > 0 && (
                <div style={{ marginTop: 20 }}>
                  <h3>Recommendations</h3>
                  <ul style={styles.recommendationsList}>
                    {recommendations.map((rec, i) => (
                      <li
                        key={i}
                        style={{
                          ...styles.recommendationItem,
                          display: "flex",
                          gap: "10px",
                          alignItems: "center",
                        }}
                      >
                        <img
                          src={`/api/cover/${rec.id}.jpg`}
                          alt={`${rec.title} cover`}
                          style={{ width: 40, height: 60, objectFit: "cover", borderRadius: 4 }}
                          onError={e => { e.target.src = "/placeholder_cover.png"; }}
                        />
                        <div>
                          <strong>{rec.title}</strong> — {rec.authors}
                          <br />
                          <em style={{ color: "#555" }}>{rec.reason}</em>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {isCoverOpen && (
                <div
                  onClick={() => setIsCoverOpen(false)}
                  style={styles.modalOverlay}
                >
                  <img
                    src={`/api/cover/${selectedBook.id}.jpg`}
                    alt="Large book cover"
                    style={styles.modalImage}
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
  );
}

const styles = {
  app: {
    fontFamily: "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif",
    backgroundColor: "#e3f2fd",
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    backgroundColor: "#1565c0",
    padding: "1rem 2rem",
    boxShadow: "0 3px 6px rgba(0,0,0,0.1)",
  },
  main: {
    display: "flex",
    flex: 1,
    padding: "1rem 2rem",
    gap: "2rem",
    flexWrap: "wrap",
    justifyContent: "center",
  },
  sidebar: {
    flex: "0 0 320px",
    backgroundColor: "#bbdefb",
    borderRadius: 8,
    padding: "1rem",
    boxShadow: "0 0 8px rgba(0,0,0,0.1)",
    display: "flex",
    flexDirection: "column",
    maxHeight: "80vh",
    overflowY: "auto",
  },
  searchBox: {
    padding: "0.5rem 0.75rem",
    borderRadius: 4,
    border: "1px solid #90caf9",
    marginBottom: "1rem",
    fontSize: "1rem",
    outline: "none",
    transition: "border-color 0.3s",
    width: "100%",
    boxSizing: "border-box",
  },
  bookList: {
    listStyle: "none",
    padding: 0,
    margin: 0,
    overflowY: "auto",
    flex: 1,
    borderTop: "1px solid #90caf9",
    maxHeight: "calc(80vh - 120px)",
  },
  bookItem: {
    padding: "0.75rem 1rem",
    cursor: "pointer",
    borderBottom: "1px solid #90caf9",
    transition: "background-color 0.3s",
    fontSize: "1.1rem",
    userSelect: "none",
  },
  bookItemSelected: {
    backgroundColor: "#90caf9",
    color: "#fff",
    fontWeight: "600",
  },
  loadMoreButton: {
    marginTop: "1rem",
    padding: "0.75rem 1.25rem",
    borderRadius: 5,
    border: "none",
    backgroundColor: "#0d47a1",
    color: "#fff",
    fontWeight: "600",
    cursor: "pointer",
    transition: "background-color 0.3s",
    width: "100%",
  },
  content: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 8,
    padding: "1rem 2rem",
    boxShadow: "0 0 8px rgba(0,0,0,0.1)",
    maxHeight: "80vh",
    overflowY: "auto",
    minWidth: 0,
  },
  bookDetails: {
    backgroundColor: "#f1f8ff",
    padding: "1rem",
    borderRadius: 6,
    boxShadow: "inset 0 0 5px #cfe1f7",
  },
  button: {
    marginTop: "1rem",
    padding: "0.75rem 1.5rem",
    borderRadius: 5,
    border: "none",
    backgroundColor: "#1565c0",
    color: "#fff",
    fontWeight: "600",
    cursor: "pointer",
    transition: "background-color 0.3s",
    fontSize: "1rem",
  },
  recommendationsList: {
    listStyle: "none",
    paddingLeft: 0,
  },
  recommendationItem: {
    marginBottom: "1rem",
    paddingBottom: "0.5rem",
    borderBottom: "1px solid #ddd",
  },
  info: {
    color: "#555",
  },
  error: {
    color: "#c62828",
  },

  modalOverlay: {
    position: "fixed",
    inset: 0,
    backgroundColor: "rgba(0,0,0,0.75)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 9999,
    cursor: "pointer",
    animation: "fadeIn 0.3s ease forwards",
  },
  modalImage: {
    maxHeight: "90vh",
    maxWidth: "90vw",
    borderRadius: 8,
    boxShadow: "0 0 15px black",
    cursor: "auto",
    animation: "scaleUp 0.3s ease forwards",
  },

  // Animations keyframes added inline using style tag below
};

// Add keyframe animations globally using a style element
const styleSheet = `
@keyframes fadeIn {
  from {opacity: 0;}
  to {opacity: 1;}
}
@keyframes scaleUp {
  from {transform: scale(0.8);}
  to {transform: scale(1);}
}
`;

// Inject styles for animations once
const styleTag = document.createElement("style");
styleTag.textContent = styleSheet;
document.head.appendChild(styleTag);

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
