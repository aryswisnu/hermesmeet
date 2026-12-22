"""Machine-specific settings for Hermes Meet.

Copy config.example.json to config.json next to this file and edit it. config.json is
git-ignored, so names, hosts and folders never end up in the repository.
Set HM_CONFIG to use a different file (tests point it at a missing file to get the defaults).
"""
import json, os
from pathlib import Path

DEFAULTS = {
    # Recording Mac: where notes are written and how Obsidian opens them.
    'vault': '~/Documents/ObsidianVault',
    'vault_name': 'ObsidianVault',
    'notes_folder': 'Meetings',
    # Summaries: who they are written for. All optional.
    'owner': '',
    'role': '',
    'org': '',
    # Summarizing Mac: how to reach the recording Mac over SSH. Empty remote means same machine.
    'remote': '',
    'remote_key': '~/.ssh/id_ed25519',
    'remote_python': '/opt/homebrew/bin/python3',
    'remote_script': 'HermesMeet/notes_remote.py',
    # Optional folder on the summarizing Mac that receives a copy of each summarized note.
    'mirror': '',
    'claude': '~/.local/bin/claude',
}


def load():
    path = Path(os.environ.get('HM_CONFIG') or Path(__file__).resolve().with_name('config.json'))
    data = json.loads(path.read_text()) if path.is_file() else {}
    unknown = set(data) - set(DEFAULTS)
    if unknown:
        raise ValueError(f'Unknown config keys: {sorted(unknown)}')
    if not all(isinstance(v, str) for v in data.values()):
        raise ValueError('Config values must be strings')
    return {**DEFAULTS, **data}


def notes_dir(cfg):
    return Path(cfg['vault']).expanduser() / cfg['notes_folder']
