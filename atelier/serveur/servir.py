"""Même application sur cinq hôtes locaux : atelier, deux aperçus et deux tampons du jeu ouvert."""
import argparse
import asyncio
import socket
from contextlib import ExitStack

import uvicorn

HOTES = ("127.0.0.1", "127.0.0.2", "127.0.0.3", "127.0.0.4", "127.0.0.5")


async def servir(port=8190, log_level="warning", lifespan="auto"):
    # Un seul processus possède les quatre sockets : fuser PORT/tcp les retrouve toutes.
    # En cas d'échec de bind, ExitStack ferme aussi celles déjà ouvertes.
    with ExitStack() as pile:
        sockets = []
        for hote in HOTES:
            sock = pile.enter_context(socket.socket(socket.AF_INET, socket.SOCK_STREAM))
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((hote, port))
            sock.listen(2048)
            sock.setblocking(False)
            sockets.append(sock)
        config = uvicorn.Config("app:app", port=port, log_level=log_level, lifespan=lifespan)
        await uvicorn.Server(config).serve(sockets=sockets)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8190)
    parser.add_argument("--log-level", default="warning", choices=("critical", "error", "warning", "info", "debug", "trace"))
    parser.add_argument("--lifespan", default="auto", choices=("auto", "on", "off"),
                        help="off : tests de l'interface seuls, sans précharger la voix")
    args = parser.parse_args()
    asyncio.run(servir(args.port, args.log_level, args.lifespan))
