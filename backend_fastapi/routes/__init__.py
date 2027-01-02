from a2wsgi import WSGIMiddleware


def register(app, legacy):
    app.mount("/", WSGIMiddleware(legacy, workers=32, send_queue_size=2))
