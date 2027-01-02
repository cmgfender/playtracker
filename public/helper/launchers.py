#!/usr/bin/env python3
"""Vestigo's helper for Heroic and Lutris on Linux, Steam Deck included.

Heroic and Lutris keep how long you played each game in files on this computer. This script reads them every
ten minutes and sends Vestigo the name, minutes, first and last play of your GOG and Epic games. That is all it
sends: games of other stores and your sign-ins stay here. It only reads, never signs in to GOG or Epic, and
needs no root.

It is set up with the line Vestigo shows under Accounts. To take it off, disconnect this computer there: the
script then removes itself. Or run it with --remove.
"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HOME = Path.home()
DATA = Path(os.environ.get('XDG_DATA_HOME') or HOME / '.local' / 'share')
CONFIG = Path(os.environ.get('XDG_CONFIG_HOME') or HOME / '.config')
FOLDER = DATA / 'vestigo' / 'launcher-helper'
SCRIPT = FOLDER / 'launchers.py'
SETTINGS = FOLDER / 'settings.json'
LOG = FOLDER / 'last-run.txt'
UNITS = CONFIG / 'systemd' / 'user'
NAME = 'vestigo-launchers'
CRON_MARK = '# Vestigo launcher helper'

HEROIC = [CONFIG / 'heroic', HOME / '.var/app/com.heroicgameslauncher.hgl/config/heroic']
LUTRIS = [DATA / 'lutris/pga.db', HOME / '.var/app/net.lutris.Lutris/data/lutris/pga.db']


class Problem(Exception):
    """Something to tell the person, in words."""


def number(value):
    try:
        n = float(value)
    except (TypeError, ValueError):
        return 0.0
    return n if 0 < n < 1e9 else 0.0


def read_json(file):
    try:
        return json.loads(file.read_text('utf-8'))
    except (OSError, ValueError):
        return None


def heroic(folder):
    """Heroic's play times: minutes, with the last play noted when a game closes."""
    times = read_json(folder / 'store' / 'timestamp.json')
    if not isinstance(times, dict):
        return {}
    names = {}
    for store, file in (('gog', 'gog_library.json'), ('epic', 'legendary_library.json')):
        library = read_json(folder / 'store_cache' / file)
        lists = [v for v in library.values() if isinstance(v, list)] if isinstance(library, dict) else []
        for g in (g for one in lists for g in one if isinstance(g, dict)):
            if isinstance(g.get('app_name'), str) and isinstance(g.get('title'), str):
                names[g['app_name']] = (store, g['title'])
    games = {}
    for app, t in times.items():
        if app not in names or not isinstance(t, dict):
            continue
        store, title = names[app]
        text = lambda k: t[k] if isinstance(t.get(k), str) else None  # noqa: E731
        games['%s_%s' % (store, app)] = {'title': title, 'minutes': int(number(t.get('totalPlayed'))), 'first': text('firstPlayed'), 'last': text('lastPlayed')}
    return games


def lutris(file):
    """Lutris's play times: hours, with the last play noted when a game closes."""
    if not file.is_file():
        return {}
    db = sqlite3.connect(file.as_uri() + '?mode=ro', uri=True, timeout=5)
    try:
        rows = db.execute("SELECT service, service_id, name, playtime, lastplayed FROM games WHERE service IN ('gog', 'egs') AND service_id <> ''").fetchall()
    finally:
        db.close()
    games = {}
    for service, app, title, hours, last in rows:
        at = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(number(last))) if number(last) else None
        games['%s_%s' % ('gog' if service == 'gog' else 'epic', app)] = {'title': str(title or ''), 'minutes': round(number(hours) * 60), 'first': None, 'last': at}
    return games


def latest(a, b):
    return max((x for x in (a, b) if x), default=None)


def earliest(a, b):
    return min((x for x in (a, b) if x), default=None)


def read_all():
    """What was played in each launcher, added up. (Two places of one launcher are copies: the higher counts.)"""
    total, found = {}, []
    for label, read, places in (('Heroic', heroic, HEROIC), ('Lutris', lutris, LUTRIS)):
        one = {}
        for place in places:
            if place.exists() and label not in found:
                found.append(label)
            try:
                games = read(place)
            except sqlite3.Error as e:
                raise Problem("%s's play times could not be read: %s" % (label, e)) from e
            for key, g in games.items():
                had = one.get(key)
                one[key] = g if not had else {**g, 'minutes': max(had['minutes'], g['minutes']), 'first': earliest(had['first'], g['first']), 'last': latest(had['last'], g['last'])}
        for key, g in one.items():
            had = total.get(key)
            total[key] = g if not had else {**had, 'minutes': had['minutes'] + g['minutes'], 'first': earliest(had['first'], g['first']), 'last': latest(had['last'], g['last'])}
    return [{'key': k, **g} for k, g in sorted(total.items()) if g['title'] and (g['minutes'] or g['last'])], found


def send(server, key, games, found):
    body = json.dumps({'pc': os.uname().nodename, 'from': found, 'games': games}).encode()
    request = urllib.request.Request(server + '/api/v1/galaxy/report', data=body, method='POST',
                                     headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json', 'User-Agent': 'Vestigo-helper'})
    try:
        with urllib.request.urlopen(request, timeout=90) as r:
            status, text = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, text = e.code, e.read()
    except OSError as e:
        raise Problem('Vestigo did not answer at %s. %s' % (server, getattr(e, 'reason', e))) from e
    try:
        answer = json.loads(text)
    except ValueError:
        answer = None
    return status, answer if isinstance(answer, dict) else {}


def ended(answer):
    """Was this computer disconnected in Vestigo?"""
    return isinstance(answer.get('details'), dict) and answer['details'].get('code') == 'key_ended'


def run(*command, **more):
    return subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True, check=False, **more)


def crontab(line=None):
    """Takes our line out of the crontab, and puts `line` in."""
    kept = [x for x in run('crontab', '-l').stdout.splitlines() if CRON_MARK not in x]
    text = '\n'.join(kept + ([line] if line else []))
    return run('crontab', '-', input=text + '\n' if text else '').returncode == 0


def start():
    """Every ten minutes from now on: a systemd timer of this user, or a line in the crontab."""
    python = sys.executable or 'python3'
    if shutil.which('systemctl'):
        UNITS.mkdir(parents=True, exist_ok=True)
        (UNITS / (NAME + '.service')).write_text('[Unit]\nDescription=Sends GOG and Epic play time to Vestigo\n\n[Service]\nType=oneshot\nExecStart="%s" "%s" --run\n' % (python.replace('%', '%%'), str(SCRIPT).replace('%', '%%')))
        (UNITS / (NAME + '.timer')).write_text('[Unit]\nDescription=Sends GOG and Epic play time to Vestigo\n\n[Timer]\nOnCalendar=*:0/10\nRandomizedDelaySec=60\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n')
        run('systemctl', '--user', 'daemon-reload')
        if run('systemctl', '--user', 'enable', '--now', NAME + '.timer').returncode == 0:
            return True
        for end in ('.service', '.timer'):
            (UNITS / (NAME + end)).unlink()
    return bool(shutil.which('crontab')) and crontab('*/10 * * * * "%s" "%s" --run %s' % (python.replace('%', '\\%'), str(SCRIPT).replace('%', '\\%'), CRON_MARK))


def remove():
    shutil.rmtree(str(FOLDER), ignore_errors=True)
    if shutil.which('crontab') and CRON_MARK in run('crontab', '-l').stdout:
        crontab()
    timer = UNITS / (NAME + '.timer')
    if timer.exists():
        run('systemctl', '--user', 'disable', NAME + '.timer')
        for end in ('.service', '.timer'):
            if (UNITS / (NAME + end)).exists():
                (UNITS / (NAME + end)).unlink()
        # (last: this may be the run the timer started, and stopping the timer does not stop it)
        run('systemctl', '--user', 'stop', NAME + '.timer')
        run('systemctl', '--user', 'daemon-reload')


def log(line):
    LOG.write_text(time.strftime('%Y-%m-%d %H:%M:%S') + '  ' + line + '\n')


def look():
    saved = read_json(SETTINGS) or {}
    try:
        status, answer = send(saved['server'], saved['key'], *read_all())
    except (Problem, KeyError) as e:
        log(str(e))
        return
    if ended(answer):
        remove()
    else:
        log('Sent.' if status == 200 else 'Vestigo answered %s: %s' % (status, answer.get('error', '')))


def set_up(server, key):
    server = server.strip().rstrip('/')
    if not server.startswith(('http://', 'https://')) or not key:
        raise Problem('Copy the whole line from Vestigo, under Accounts, and paste it here again.')
    games, found = read_all()
    if not found:
        raise Problem('Neither Heroic nor Lutris was found for this user. Play a game in one of them first, then paste the line again.')
    print('Reading your play time from %s...' % ' and '.join(found))
    status, answer = send(server, key, games, found)
    if ended(answer):
        raise Problem('This line is not complete, or this computer was disconnected since. Make a new line in Vestigo, under Accounts.')
    if status != 200 or not answer.get('ok'):
        raise Problem('Vestigo said: %s' % answer['error'] if answer.get('error') else
                      '%s answered, but not as Vestigo does (code %s). If a sign-in page stands in front of it, use its address at home.' % (server, status))
    try:
        with urllib.request.urlopen(urllib.request.Request(server + '/helper/launchers.py', headers={'User-Agent': 'Vestigo-helper'}), timeout=60) as r:
            code = r.read()
    except OSError as e:
        raise Problem('The script could not be saved: %s' % e) from e
    FOLDER.mkdir(parents=True, exist_ok=True)
    SCRIPT.write_bytes(code)
    # (only this user may read the key)
    with open(os.open(str(SETTINGS), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
        json.dump({'server': server, 'key': key}, f)
    log('Set up.')
    for a in answer.get('accounts', []):
        print('  %s: %s played games' % ('GOG' if a['platform'] == 'gog' else 'Epic', a['games']))
    if start():
        print('Done. Vestigo now follows along by itself while this computer is on. You can close this window.')
    else:
        print('Your games are in Vestigo. It can\'t follow along by itself, because this system has no systemd for users and no cron.\n'
              'Have this run every ten minutes:\n  python3 "%s" --run' % SCRIPT)


def main(args):
    if args == ['--remove']:
        remove()
        print('The Vestigo helper is gone from this computer. What it sent stays in Vestigo.')
    elif args == ['--run']:
        look()
    else:
        try:
            set_up(*(args + ['', ''])[:2])
        except Problem as e:
            print(e, file=sys.stderr)
            return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
