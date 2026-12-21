"""Assemblage hors ligne des modules de référence, sans lancer le générateur."""
import html
import json
from pathlib import Path

SIMU = Path(__file__).with_name("simu")


def reference(jusqua: int | None = None) -> list[tuple[str, str]]:
    """Lit les modules dans l'ordre du manifeste ; 0 donne un préfixe vide."""
    catalogue = json.loads((SIMU / "modules.json").read_text(encoding="utf-8"))
    if jusqua is not None and not 0 <= jusqua <= len(catalogue):
        raise ValueError(f"Le préfixe doit être compris entre 0 et {len(catalogue)}")
    return [(m["id"], (SIMU / (m["id"] + ".js")).read_text(encoding="utf-8"))
            for m in catalogue[:jusqua]]


def assembler(modules: list[tuple[str, str]], titre: str) -> str:
    """Un seul script module : les déclarations précédentes restent accessibles."""
    sections = "\n".join(f"// ===== MODULE {ident} =====\n{code}" for ident, code in modules)
    return ('<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>'
            + html.escape(titre) + '</title>\n'
            '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
            '<link rel="icon" href="data:,">\n'
            '<script type="importmap">{"imports":{"three":"/lib/three.module.js","three/addons/":"/lib/addons/"}}</script>\n'
            '<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}</style>'
            '</head><body>\n<script type="module">\n'
            "import * as THREE from 'three';\n" + "import * as RESSOURCES from '/lib/ressources/ressources.js';\n" + sections + '\nawait J.demarrerRendu();\n</script></body></html>\n')
