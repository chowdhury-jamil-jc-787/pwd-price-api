"""One process owns the job registry, request token and Gemini pacing lock."""

import os

bind = "0.0.0.0:" + str(int(os.environ.get("PORT", "10000")))
workers = 1
worker_class = "gthread"
threads = 4
preload_app = False
timeout = 180
graceful_timeout = 25
keepalive = 3
# Never log BOQ search terms, auth headers or query strings.
accesslog = None
errorlog = "-"
control_socket_disable = True
