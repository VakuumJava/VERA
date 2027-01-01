import os


def main():
    import uvicorn
    from vera.app import app

    if not os.environ.get("VERA_TOKEN"):
        raise SystemExit("Start the backend with the VERA desktop launcher.")
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host="127.0.0.1",
            port=int(os.environ.get("VERA_PORT", "8765")),
            log_level="info",
            timeout_graceful_shutdown=2,
        )
    )
    app.state.request_shutdown = lambda: setattr(server, "should_exit", True)
    server.run()


if __name__ == "__main__":
    import multiprocessing

    multiprocessing.freeze_support()
    main()
