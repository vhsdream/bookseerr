# Bookseerr

Bookseerr is a full-stack web application for getting **AI-powered recommendations** for your next book to read! 

Inspired by [**Jellyseerr**](https://github.com/fallenbagel/jellyseerr), it features a modern frontend and a backend API, both containerized for easy deployment.

## Features
- Browse and search for books
- View book details and cover images
- Responsive web interface
- Backend API for book data
- Dockerized for simple setup and deployment

## Project Structure
```
bookseerr/
├── backend/
│   ├── Dockerfile
│   └── app/
│       ├── main.py
│       └── requirements.txt
├── frontend/
│   ├── index.html
│   ├── main.js
│   ├── style.css
│   └── placeholder_cover.png
└── docker-compose.yml
```

## Getting Started

### Prerequisites
- Docker & Docker Compose
- Ollama & model (default: **gemma3:27b**)
- Calibre

### Quick Start
1. Clone the repository:
   ```bash
   git clone https://gitlab.bertorello.info/marco/bookseerr.git
   cd bookseerr
   ```
2. Copy the `.env.example` file to `.env` and customize your [**Ollama**](https://ollama.com/) settings and [**Calibre**](https://calibre-ebook.com/) library path:
   ```bash
   cp .env.example .env
   vi .env
   ```
3. Build and start the application:
   ```bash
   docker compose up --build
   ```
4. Access the frontend at [http://localhost:8000](http://localhost:8000) (default port).

### Backend
- Located in `backend/app/main.py`
- Python dependencies in `backend/app/requirements.txt`
- Dockerfile for backend setup in `backend/Dockerfile`

### Frontend
- Static files in `frontend/`
- Main entry: `index.html`
- JavaScript: `main.js`
- Styles: `style.css`

## Development
- Edit frontend files in `frontend/`
- Edit backend API in `backend/app/main.py`
- Rebuild containers after code changes:
  ```bash
  docker compose up --build
  ```

## Contributing
Pull requests and issues are welcome! Please follow best practices and provide clear commit messages.

## License

This project is licensed under the **GNU General Public License v3.0 or later (GPLv3+)**.

You are free to:

- **Use** the software for any purpose  
- **Study** how it works and adapt it to your needs  
- **Share** it with others  
- **Improve** it and release your improvements to the public  

under the conditions defined in the [GNU GPL v3.0](https://www.gnu.org/licenses/gpl-3.0.en.html).

### Key points:
- **Copyleft:** Any modified versions you distribute must also be licensed under the GPL v3 or a later version, ensuring the same freedoms for others.  
- **Source availability:** If you distribute the application (modified or unmodified), you must make the source code available.  
- **No warranty:** This software is provided *“as-is”*, without any express or implied warranty.  

### Full License Text
Visit [https://www.gnu.org/licenses/gpl-3.0.en.html](https://www.gnu.org/licenses/gpl-3.0.en.html)  to see the complete terms.
