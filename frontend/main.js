

// API key for authentication, fetched from backend config

const { useState, useEffect, useRef } = React;

function App() {
  const [apiKey, setApiKey] = useState(null);
  // Fetch API key from backend config
  useEffect(() => {
    fetch('/api/config')
      .then(res => res.json())
      .then(data => {
        setApiKey(data.API_KEY);
      });
  }, []);
  // Theme switcher state and logic
  const [theme, setTheme] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('theme') || 'light';
    }
    return 'light';
  });

  useEffect(() => {
    document.body.classList.toggle('dark-theme', theme === 'dark');
    window.localStorage.setItem('theme', theme);
  }, [theme]);

  function toggleTheme() {
    setTheme(t => (t === 'light' ? 'dark' : 'light'));
  }
  const [showQueue, setShowQueue] = useState(false);
  const [queueBooks, setQueueBooks] = useState([]);

  // Fetch queue books from backend
  function fetchQueueBooks() {
    if (!apiKey) return;
    fetch('/api/requested?details=1', {
      headers: { 'X-API-KEY': apiKey }
    })
      .then(res => res.json())
      .then(data => setQueueBooks(data.books || []))
      .catch(() => setQueueBooks([]));
  }

  // Toggle queue dropdown
  function toggleQueue() {
    if (!showQueue) fetchQueueBooks();
    setShowQueue(v => !v);
  }

  const PAGE_SIZE = 50;
  const [books, setBooks] = useState([]);
  const [selectedBook, setSelectedBook] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [loadingBooks, setLoadingBooks] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [error, setError] = useState(null);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [errorDetails, setErrorDetails] = useState('');
  const [searchTerm, setSearchTerm] = useState("");
  const [offset, setOffset] = useState(0);
  const [allLoaded, setAllLoaded] = useState(false);
  const [isCoverOpen, setIsCoverOpen] = useState(false);
  const [showWarning, setShowWarning] = useState(false);
  const [requestedIds, setRequestedIds] = useState([]);

  const searchTimeoutRef = useRef(null);
  // Accessibility: refs for modal focus management
  const coverModalRef = useRef(null);
  const coverTriggerRef = useRef(null);
  const warningModalRef = useRef(null);
  const warningButtonRef = useRef(null);

  // Show warning modal on first visit and fetch requested books
  useEffect(() => {
    if (!apiKey) return;
    
    // Initialize CSRF protection by making a request to get the CSRF cookie
    fetch('/api/csrf-token', {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-API-KEY': apiKey }
    }).catch(console.error);

    fetch('/api/requested', {
      headers: { 'X-API-KEY': apiKey }
    })
      .then(res => res.json())
      .then(data => setRequestedIds(data.requested || []))
      .catch(() => setRequestedIds([]));

    // Only show modal if not previously acknowledged
    if (!window.localStorage.getItem("llm_warning_shown")) {
      setShowWarning(true);
    } else {
      setShowWarning(false);
    }
  }, [apiKey]);

  function closeWarning() {
    setShowWarning(false);
    window.localStorage.setItem("llm_warning_shown", "1");
  }

  function closeErrorModal() {
    setShowErrorModal(false);
    setErrorDetails('');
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

  // Accessibility: Trap focus in cover modal and close on ESC
  useEffect(() => {
    if (!isCoverOpen) return;
    const focusable = coverModalRef.current?.querySelectorAll('img,button,[tabindex]:not([tabindex="-1"])');
    const first = focusable?.[0];
    const last = focusable?.[focusable.length - 1];
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setIsCoverOpen(false);
      }
      if (e.key === "Tab" && focusable && focusable.length > 0) {
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    // Focus modal
    setTimeout(() => { first?.focus(); }, 0);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      // Return focus to trigger
      coverTriggerRef.current?.focus();
    };
  }, [isCoverOpen]);

  // Accessibility: Trap focus in warning modal and close on ESC
  useEffect(() => {
    if (!showWarning) return;
    const focusable = warningModalRef.current?.querySelectorAll('button,[tabindex]:not([tabindex="-1"])');
    const first = focusable?.[0];
    const last = focusable?.[focusable.length - 1];
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        closeWarning();
      }
      if (e.key === "Tab" && focusable && focusable.length > 0) {
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    setTimeout(() => { first?.focus(); }, 0);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      warningButtonRef.current?.focus();
    };
  }, [showWarning]);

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

    if (!apiKey) return;
    fetch(url, {
      headers: { 'X-API-KEY': apiKey }
    })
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

  // Initial load: fetch books only after API key is loaded
  useEffect(() => {
    if (apiKey) {
      fetchBooks(0, "");
    }
  }, [apiKey]);

  // Debounce search input and fetch accordingly
  useEffect(() => {
    // Only trigger search if user has typed something
    if (searchTerm.trim() !== "") {
      setError(null);
      setSelectedBook(null);
      setRecommendations([]);
      setAllLoaded(false);
      setIsCoverOpen(false);

      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

      searchTimeoutRef.current = setTimeout(() => {
        fetchBooks(0, searchTerm);
      }, 400);
    }
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [searchTerm]);

  function selectBook(book) {
    setSelectedBook(null);
    setRecommendations([]);
    setError(null);
    setIsCoverOpen(false);

    if (!apiKey) return;
    fetch(`/api/book/${book.id}`, {
      headers: { 'X-API-KEY': apiKey }
    })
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

    const browserLang = navigator.language || navigator.userLanguage || "en";
    if (!apiKey) return;
    
    // Create a timeout promise to handle request timeouts
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('The AI service is taking too long to respond. Please try again later.')), 30000) // 30 second timeout
    );

    // Function to get CSRF token from cookies
    function getCSRFToken() {
      const cookieMatch = document.cookie.match(new RegExp(`(^| )${'__Host-csrftoken'}=([^;]+)`));
      return cookieMatch ? cookieMatch[2] : null;
    }

    // Get CSRF token
    const csrfToken = getCSRFToken();
    if (!csrfToken) {
      setError("CSRF token not found. Please refresh the page.");
      setLoadingRecs(false);
      return;
    }

    // Create the fetch promise
    const fetchPromise = fetch("/api/recommend", {
      method: "POST",
      credentials: 'include',
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": apiKey,
        "x-csrf-token": csrfToken
      },
      body: JSON.stringify({ book_id: selectedBook.id, language: browserLang }),
    });

    // Race the fetch against the timeout
    Promise.race([fetchPromise, timeoutPromise])
      .then(async (response) => {
        if (!response.ok) {
          try {
            const errorData = await response.json();
            let errorMessage = "Failed to get recommendations";
            
            // Handle different HTTP status codes with specific messages
            if (response.status === 503) {
              errorMessage = "The AI service is currently unavailable. Please try again later.";
            } else if (response.status === 502) {
              errorMessage = "Could not connect to the AI service. The service might be down or unreachable.";
            } else if (response.status >= 500) {
              errorMessage = `Server error (${response.status}): The AI service encountered an internal error.`;
            } else if (errorData.detail) {
              errorMessage = errorData.detail;
            }
            
            throw new Error(errorMessage);
          } catch (e) {
            // If we can't parse the error response, use a generic message
            throw new Error(`Failed to get recommendations (HTTP ${response.status})`);
          }
        }
        return response.json();
      })
      .then(data => {
        setRecommendations(data.result || []);
        setLoadingRecs(false);
        // After getting recommendations, refresh requested IDs
        if (!apiKey) return;
        fetch('/api/requested', {
          headers: { 'X-API-KEY': apiKey }
        })
          .then(res => res.json())
          .then(data => setRequestedIds(data.requested || []))
          .catch(() => {});
      })
      .catch((err) => {
        // Handle network errors specifically
        let errorMessage = err.message;
        let errorDetails = errorMessage;
        
        if (err.name === 'TypeError' && err.message.includes('Failed to fetch')) {
          errorMessage = "Could not connect to the server. Please check your internet connection and try again.";
          errorDetails = `Network error: ${err.message}`;
        } else if (err.name === 'AbortError') {
          errorMessage = "The request was cancelled because it took too long.";
          errorDetails = "Request timeout: The server took too long to respond.";
        }
        
        setError(errorMessage);
        setErrorDetails(errorDetails);
        setShowErrorModal(true);
        setLoadingRecs(false);
      });
  }

  function handleRequestBook(bookId) {
    if (!bookId) return;
    if (!apiKey) return;
    
    // Get CSRF token
    const csrfToken = document.cookie
      .split('; ')
      .find(row => row.startsWith('__Host-csrftoken='))
      ?.split('=')[1];
      
    if (!csrfToken) {
      setError("CSRF token not found. Please refresh the page.");
      return;
    }
    
    fetch(`/api/request/${encodeURIComponent(bookId)}`, {
      method: "POST",
      credentials: 'include',
      headers: {
        "X-API-KEY": apiKey,
        "x-csrf-token": csrfToken
      }
    })
      .then(res => {
        if (!res.ok) {
          return res.json().then(err => { throw new Error(err.detail || `Failed to request book (HTTP ${res.status})`) });
        }
        return res.json();
      })
      .then(() => {
        setRequestedIds(prev => [...prev, bookId]);
        setError(null);
      })
      .catch((err) => {
        setError(`Request failed: ${err.message}`);
        alert(`Request failed: ${err.message}`);
      });
  }

  return (
    <>
      {showWarning && (
        <div className="modal-overlay" style={{zIndex: 10000}} role="dialog" aria-modal="true" aria-label="Warning dialog" ref={warningModalRef}>
          <div className="llm-warning-modal" onClick={e => e.stopPropagation()}>
            <h2 style={{color: '#c62828', marginTop: 0}}>PAY ATTENTION</h2>
            <p style={{fontWeight: 500, fontSize: '1.1rem', margin: '1.5em 0'}}>
              LLMs can hallucinate and make mistakes. Please verify important informations.
            </p>
            <button className="button" onClick={closeWarning} style={{marginTop: '1em'}} ref={warningButtonRef} autoFocus>OK, I understand</button>
          </div>
        </div>
      )}
      {showErrorModal && (
        <div 
          className="modal-overlay" 
          style={{zIndex: 10000}} 
          role="dialog" 
          aria-modal="true" 
          aria-label="Error details dialog"
          onClick={closeErrorModal}
        >
          <div className="error-modal" onClick={e => e.stopPropagation()}>
            <h2 style={{color: '#c62828', marginTop: 0, display: 'flex', alignItems: 'center', gap: '0.5em'}}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
              </svg>
              Error Getting Recommendations
            </h2>
            
            <div className="error-details">
              <h3>What went wrong:</h3>
              <p>{error}</p>
              
              {errorDetails && (
                <>
                  <h3>Technical details:</h3>
                  <pre>{errorDetails}</pre>
                </>
              )}
              
              <h3>Possible solutions:</h3>
              <ul className="solutions-list">
                <li>Check if the AI service is running and accessible</li>
                <li>Verify your internet connection</li>
                <li>Try again in a few moments</li>
                <li>Contact support if the issue persists</li>
              </ul>
            </div>
            
            <div className="error-actions">
              <button 
                className="button button-secondary"
                onClick={closeErrorModal}
                aria-label="Close error message"
              >
                Close
              </button>
              <button 
                className="button button-primary"
                onClick={() => {
                  closeErrorModal();
                  getRecommendations();
                }}
                aria-label="Try getting recommendations again"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{marginRight: '0.5em'}}>
                  <path d="M21.5 2v6h-6M2.5 22v-6h6M22 12.5a10 10 0 0 0-17-7.36M2 12.5a10 10 0 0 0 17 7.36"></path>
                </svg>
                Try Again
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="app" style={showWarning ? {filter: 'blur(2px)', pointerEvents: 'none', userSelect: 'none'} : {}}>
        <header className="header">
          <h1>📚 Bookseerr</h1>
        </header>
        <main className="main" role="main">
          <nav className="sidebar" aria-label="Book list and search">
            <input
              type="search"
              placeholder="Search books by title or author..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="search-box"
              aria-label="Search books by title or author"
            />
            {loadingBooks && <p className="info">Loading books...</p>}
            {error && <p className="error">{error}</p>}
            <ul className="book-list" role="listbox" aria-label="Books">
              {books.length === 0 && !loadingBooks && <p className="info">No books found.</p>}
              {books.map(book => (
                <li
                  key={book.id}
                  onClick={() => selectBook(book)}
                  className={`book-item${selectedBook?.id === book.id ? ' selected' : ''}`}
                  style={{ display: "flex", alignItems: "center", gap: "10px" }}
                  role="option"
                  aria-selected={selectedBook?.id === book.id}
                  tabIndex={0}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') selectBook(book); }}
                >
                  <img
                    src={`/api/cover/${book.id}.jpg`}
                    alt={book.title ? `${book.title} cover` : `Book cover`}
                    className="book-cover"
                    onError={e => {
                      e.target.src = "/placeholder_cover.png";
                      e.target.alt = book.title ? `No cover available for ${book.title}` : "No cover available";
                    }}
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
          </nav>
          <section className="content">
            <h2 className="section-title">
              {selectedBook ? "Book Details" : "Select a book"}
            </h2>
            {!selectedBook && <p className="info">Click a book on the left to see details here.</p>}
            {selectedBook && (
              <>
                <div className="details-flex" style={{ display: 'flex', alignItems: 'flex-start', gap: '2em' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <img
                      src={`/api/cover/${selectedBook.id}.jpg`}
                      alt={`${selectedBook.title} cover`}
                      className="cover-large"
                      onClick={() => setIsCoverOpen(true)}
                      onError={e => { e.target.src = "/placeholder_cover.png"; }}
                      tabIndex={0}
                      aria-label="Enlarge book cover"
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setIsCoverOpen(true); }}
                      ref={coverTriggerRef}
                    />
                    <small className="cover-hint" style={{ display: 'block', marginTop: '0.5em', color: '#888' }}>
                      Click to enlarge
                    </small>
                  </div>
                  <div className="book-details" style={{ flex: 1 }}>
                    <p><strong>Title:</strong> {selectedBook.title}</p>
                    <p><strong>Authors:</strong> {selectedBook.authors}</p>
                    <p><strong>Tags:</strong> {selectedBook.tags || "None"}</p>
                    <p><strong>ISBN:</strong> {selectedBook.isbn || "N/A"}</p>
                  </div>
                </div>
                <button
                  onClick={getRecommendations}
                  disabled={loadingRecs || !apiKey}
                  className="button"
                  style={{ marginTop: '2em' }}
                >
                  {loadingRecs
                    ? "Loading recommendations..."
                    : !apiKey
                      ? "Loading..."
                      : "Get Recommendations"}
                </button>
                {recommendations.length > 0 && (
                  <div className="recommendations-section">
                    <h3>Recommendations</h3>
                    <ul className="recommendations-list">
                      {recommendations.map((rec, i) => (
                        <li
                          key={i}
                          className="recommendation-item"
                          style={{ display: "flex", gap: "16px", alignItems: "flex-start", padding: "12px 0" }}
                        >
                          <>
                            <img
                              src={rec.id ? `/api/cover/${rec.id}.jpg` : "/placeholder_cover.png"}
                              alt={rec.title ? `${rec.title} cover` : `Book cover`}
                              className="book-cover"
                              style={{ flexShrink: 0 }}
                              onError={e => {
                                e.target.src = "/placeholder_cover.png";
                                e.target.alt = rec.title ? `No cover available for ${rec.title}` : "No cover available";
                              }}
                            />
                            <div style={{ flex: 1 }}>
                              <strong>{rec.title}</strong> — {rec.authors}
                              <br />
                              <em className="rec-reason">{rec.reason}</em>
                            </div>
                            {rec.id ? (
                              <a
                                href={`/api/download/${rec.id}`}
                                className="button button-download"
                                style={{ marginLeft: "auto", marginTop: "0.5em" }}
                                download
                              >
                                Download
                              </a>
                            ) : (
                              <>
                                <button
                                  className="button button-request"
                                  style={{ marginLeft: "auto", marginTop: "0.5em" }}
                                  onClick={() => handleRequestBook(rec.title + '|' + rec.authors)}
                                  disabled={requestedIds.includes(rec.title + '|' + rec.authors)}
                                >
                                  {requestedIds.includes(rec.title + '|' + rec.authors) ? "Requested" : "Request"}
                                </button>
                                <button
                                  className="button button-google"
                                  style={{ marginLeft: "0.5em", marginTop: "0.5em", background: '#4285F4', color: 'white', border: 'none', borderRadius: '4px', padding: '0.5em 1em', display: 'inline-flex', alignItems: 'center', gap: '0.5em' }}
                                  title="Search on Google"
                                  onClick={() => window.open(`https://www.google.com/search?q=${encodeURIComponent(rec.title + ' - ' + rec.authors)}`, '_blank')}
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 48 48" style={{ verticalAlign: 'middle' }}><path fill="#4285F4" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.3-5.7 7-11.3 7-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l6-5.8C34.5 5.5 29.6 3 24 3 12.9 3 4 11.9 4 23s8.9 20 20 20c11.1 0 20-9 20-20 0-1.3-.1-2.7-.4-4.1z"/><path fill="#34A853" d="M6.3 14.7l6.6 4.8C14.5 16.1 18.9 13 24 13c3.1 0 5.9 1.2 8 3.1l6-5.8C34.5 5.5 29.6 3 24 3 14.7 3 6.6 9.6 6.3 14.7z"/><path fill="#FBBC05" d="M24 43c5.3 0 10.2-2 13.9-5.2l-6.4-5.2C29.2 34.7 26.7 36 24 36c-5.5 0-10.1-3.5-11.7-8.3l-6.6 5.1C9.7 39.7 16.3 43 24 43z"/><path fill="#EA4335" d="M43.6 20.5H42V20H24v8h11.3c-1.3 3.5-4.7 6-9.3 6-5.5 0-10.1-3.5-11.7-8.3l-6.6 5.1C9.7 39.7 16.3 43 24 43c5.3 0 10.2-2 13.9-5.2l-6.4-5.2C29.2 34.7 26.7 36 24 36c-5.5 0-10.1-3.5-11.7-8.3l-6.6 5.1C9.7 39.7 16.3 43 24 43z"/></svg>
                                  Google
                                </button>
                              </>
                            )}
                          </>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {isCoverOpen && (
                  <div
                    onClick={() => setIsCoverOpen(false)}
                    className="modal-overlay"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Large book cover dialog"
                    ref={coverModalRef}
                  >
                    <img
                      src={`/api/cover/${selectedBook.id}.jpg`}
                      alt={selectedBook.title ? `Large cover of ${selectedBook.title}` : "Large book cover"}
                      className="modal-image"
                      tabIndex={0}
                      onClick={e => e.stopPropagation()}
                      onError={e => {
                        e.target.src = "/placeholder_cover.png";
                        e.target.alt = selectedBook.title ? `No large cover available for ${selectedBook.title}` : "No large cover available";
                      }}
                    />
                  </div>
                )}
              </>
            )}
          </section>
        </main>
        <footer className="site-footer">
          <div className="footer-content" style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', maxWidth: 1200, margin: '0 auto', width: '100%'}}>
            <div className="footer-links">
              © 2025 <a href="mailto:me@marcobertorello.it">Marco Bertorello</a>
              | <a href="https://gitlab.bertorello.info/marco/bookseerr" target="_blank" rel="noopener">Download</a>
              | <a href="https://www.gnu.org/licenses/gpl-3.0.en.html" target="_blank" rel="noopener">License</a>
            </div>
            <div className="footer-buttons" style={{display: 'flex', gap: '0.5em'}}>
              <button
                className="theme-switcher"
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                onClick={toggleTheme}
                style={{
                  width: 32, height: 32, borderRadius: '50%', background: theme === 'dark' ? '#222' : '#fff', boxShadow: '0 2px 8px #0002', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, color: theme === 'dark' ? '#ffd600' : '#1976d2', position: 'relative'
                }}
              >
                <span style={{fontSize: 18}}>{theme === 'dark' ? '🌙' : '☀️'}</span>
              </button>
              <div style={{position: 'relative'}}>
                <button
                  className="queue-icon"
                  aria-label="Show requests queue"
                  onClick={toggleQueue}
                  style={{
                    width: 32, height: 32, borderRadius: '50%', background: theme === 'dark' ? '#222' : '#fff', boxShadow: '0 2px 8px #0002', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, color: '#1976d2', position: 'relative'
                  }}
                >
                  <span style={{fontSize: 18}}>🕑</span>
                </button>
                {showQueue && (
                  <div className="queue-dropdown" style={{position: 'absolute', bottom: 40, right: 0, minWidth: 320, background: theme === 'dark' ? '#222' : '#fff', borderRadius: 12, boxShadow: '0 4px 24px #0003', padding: '1em', maxHeight: 400, overflowY: 'auto', color: theme === 'dark' ? '#eee' : '#222', zIndex: 100}}>
                    <h3 style={{marginTop: 0, marginBottom: '0.5em', fontWeight: 600, fontSize: '1.1em'}}>Requests Queue</h3>
                    {queueBooks.length === 0 ? (
                      <p style={{color: theme === 'dark' ? '#888' : '#888'}}>No requests yet.</p>
                    ) : (
                      <ul style={{listStyle: 'none', padding: 0, margin: 0}}>
                        {queueBooks.map((book, i) => (
                          <li key={i} style={{padding: '0.5em 0', borderBottom: theme === 'dark' ? '1px solid #444' : '1px solid #eee', display: 'flex', alignItems: 'center', gap: '8px'}}>
                            <div style={{flex: 1}}>
                              <strong>{book.title || book.book_id}</strong><br/>
                              <small>{book.authors || ''}</small><br/>
                              <span style={{color: '#888', fontSize: '0.9em'}}>Requested at: {book.requested_at}</span>
                            </div>
                            {book.title && book.authors && (
                              <>
                                <a
                                  href={`https://z-library.sk/s/${encodeURIComponent(book.title + ' ' + book.authors)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Search on Z-Library"
                                  style={{marginLeft: '4px', display: 'inline-flex', alignItems: 'center'}}
                                >
                                  {/* Download arrow icon */}
                                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1976d2" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14"/><polyline points="19 12 12 19 5 12"/></svg>
                                </a>
                                <a
                                  href={`https://www.google.com/search?q=${encodeURIComponent(book.title + ' - ' + book.authors)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Search on Google"
                                  style={{marginLeft: '4px', display: 'inline-flex', alignItems: 'center'}}
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 48 48" style={{ verticalAlign: 'middle' }}><path fill="#4285F4" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.3-5.7 7-11.3 7-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l6-5.8C34.5 5.5 29.6 3 24 3 12.9 3 4 11.9 4 23s8.9 20 20 20c11.1 0 20-9 20-20 0-1.3-.1-2.7-.4-4.1z"/><path fill="#34A853" d="M6.3 14.7l6.6 4.8C14.5 16.1 18.9 13 24 13c3.1 0 5.9 1.2 8 3.1l6-5.8C34.5 5.5 29.6 3 24 3 14.7 3 6.6 9.6 6.3 14.7z"/><path fill="#FBBC05" d="M24 43c5.3 0 10.2-2 13.9-5.2l-6.4-5.2C29.2 34.7 26.7 36 24 36c-5.5 0-10.1-3.5-11.7-8.3l-6.6 5.1C9.7 39.7 16.3 43 24 43z"/><path fill="#EA4335" d="M43.6 20.5H42V20H24v8h11.3c-1.3 3.5-4.7 6-9.3 6-5.5 0-10.1-3.5-11.7-8.3l-6.6 5.1C9.7 39.7 16.3 43 24 43c5.3 0 10.2-2 13.9-5.2l-6.4-5.2C29.2 34.7 26.7 36 24 36c-5.5 0-10.1-3.5-11.7-8.3l-6.6 5.1C9.7 39.7 16.3 43 24 43z"/></svg>
                                </a>
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}



ReactDOM.createRoot(document.getElementById("root")).render(<App />);
