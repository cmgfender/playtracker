#!/usr/bin/env python3
"""Vestigo PC Game Tool, for Linux, Steam Deck included.

Heroic, Lutris and Prism Launcher keep how long you played each game in files on this computer. This script reads
them every ten minutes and sends Vestigo the name, minutes, first and last play of those games. That is all it
sends: Steam's games and your sign-ins stay here. It only reads, signs in nowhere, listens on no port and needs no
root. Every message is signed: the key never crosses the network, and only an answer with Vestigo's signature counts.

It is set up with the line Vestigo shows under Accounts. To take it off, disconnect this computer there: the
script then removes itself. Or run it with --remove.
"""
import configparser
import hashlib
import hmac
import json
import os
import re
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
FOLDER = DATA / 'vestigo' / 'pc-game-tool'
SCRIPT = FOLDER / 'launchers.py'
SETTINGS = FOLDER / 'settings.json'
LOG = FOLDER / 'last-run.txt'
UNITS = CONFIG / 'systemd' / 'user'
NAME = 'vestigo-pc-game-tool'
CRON_MARK = '# Vestigo PC Game Tool'

HEROIC = [CONFIG / 'heroic', HOME / '.var/app/com.heroicgameslauncher.hgl/config/heroic']
PRISM = [DATA / 'PrismLauncher', HOME / '.var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher']
REPORT = '/api/v1/galaxy/report'
# a store's own launcher set up in Lutris is no game
LAUNCHER = re.compile(r'^(battle\.?net|ea( app| desktop)?|origin|ubisoft connect|uplay|epic games( store| launcher)?|gog galaxy|rockstar games launcher|amazon games|steam|itch(\.io)?|heroic.*|prism launcher|minecraft launcher)$', re.I)
LUTRIS = [DATA / 'lutris/pga.db', HOME / '.var/app/net.lutris.Lutris/data/lutris/pga.db']


class Problem(Exception):
    """Something to tell the person, in words."""


def number(value, most=1e9):
    try:
        n = float(value)
    except (TypeError, ValueError):
        return 0.0
    return n if 0 < n < most else 0.0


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
    for store, file in (('gog', 'store_cache/gog_library.json'), ('epic', 'store_cache/legendary_library.json'),
                        ('pcgames', 'store_cache/nile_library.json'), ('pcgames', 'sideload_apps/library.json')):
        library = read_json(folder / file)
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
        games['%s_%s' % (store, 'heroic:' + app if store == 'pcgames' else app)] = {'title': title, 'minutes': int(number(t.get('totalPlayed'))), 'first': text('firstPlayed'), 'last': text('lastPlayed')}
    return games


def lutris(file):
    """Lutris's play times: hours, with the last play noted when a game closes."""
    if not file.is_file():
        return {}
    db = sqlite3.connect(file.as_uri() + '?mode=ro', uri=True, timeout=5)
    try:
        rows = db.execute("SELECT service, service_id, slug, name, playtime, lastplayed FROM games WHERE COALESCE(service, '') <> 'steam' AND COALESCE(runner, '') IN ('', 'wine', 'linux', 'dosbox', 'scummvm', 'flatpak')").fetchall()
    finally:
        db.close()
    games = {}
    for service, app, slug, title, hours, last in rows:
        if service in ('gog', 'egs') and app:
            key = '%s_%s' % ('gog' if service == 'gog' else 'epic', app)
        elif slug and not LAUNCHER.match(str(title or '')):
            key = 'pcgames_lutris:%s' % slug
        else:
            continue
        at = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(number(last))) if number(last) else None
        games[key] = {'title': str(title or ''), 'minutes': round(number(hours) * 60), 'first': None, 'last': at}
    return games


def prism(folder):
    """Prism Launcher's play times: seconds for each instance, all of them Minecraft."""
    total, last = 0, 0
    for file in folder.glob('instances/*/instance.cfg'):
        values = configparser.RawConfigParser(strict=False)
        try:
            text = file.read_text('utf-8')
            values.read_string(text if text.lstrip().startswith('[') else '[General]\n' + text)
        except (OSError, ValueError, configparser.Error):
            continue
        get = lambda k, most=1e9: number(values.get('General', k, fallback=0), most)  # noqa: E731
        total += get('totalTimePlayed')
        started = get('lastLaunchTime', 1e13) / 1000
        last = max(last, started + get('lastTimePlayed') if started else 0)
    if not total:
        return {}
    at = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(last)) if last else None
    return {'pcgames_minecraft:java': {'title': 'Minecraft: Java Edition', 'minutes': round(total / 60), 'first': None, 'last': at}}


def latest(a, b):
    return max((x for x in (a, b) if x), default=None)


def earliest(a, b):
    return min((x for x in (a, b) if x), default=None)


def read_all():
    """What was played in each launcher, added up. (Two places of one launcher are copies: the higher counts.)"""
    total, found = {}, []
    for label, read, places in (('Heroic', heroic, HEROIC), ('Lutris', lutris, LUTRIS), ('Prism Launcher', prism, PRISM)):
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


def sign(key, *parts):
    return hmac.new(key.encode(), '\n'.join(('v1',) + parts).encode(), hashlib.sha256).hexdigest()


class Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        """A signed message goes where you set it up, and nowhere else."""


def send(saved, games, found):
    """The answer's code and content, and whether Vestigo itself gave it."""
    server, key = saved['server'], saved['key']
    # (a number is never used twice, even if this stops right after)
    saved['number'] = max(saved.get('number', 0) + 1, int(time.time() * 1000))
    if SETTINGS.exists():
        save(saved)
    n = str(saved['number'])
    body = json.dumps({'pc': os.uname().nodename, 'from': found, 'games': games}).encode()
    digest = hashlib.sha256(body).hexdigest()
    who = hashlib.sha256(('id:' + key).encode()).hexdigest()[:16]
    request = urllib.request.Request(server + REPORT, data=body, method='POST', headers={
        'Authorization': 'Vestigo1 ' + ':'.join((who, n, digest, sign(key, 'POST', REPORT, n, digest))),
        'Content-Type': 'application/json', 'User-Agent': 'Vestigo-PC-Game-Tool'})
    try:
        with urllib.request.build_opener(Stay).open(request, timeout=90) as r:
            status, text, given = r.status, r.read(1000000), r.headers.get('X-Vestigo-Signature')
    except urllib.error.HTTPError as e:
        status, text, given = e.code, e.read(1000000), e.headers.get('X-Vestigo-Signature')
    except OSError as e:
        raise Problem('Vestigo did not answer at %s. %s' % (server, getattr(e, 'reason', e))) from e
    try:
        answer = json.loads(text)
    except ValueError:
        answer = None
    genuine = hmac.compare_digest(given or '', sign(key, 'answer', n, str(status), hashlib.sha256(text).hexdigest()))
    return status, answer if isinstance(answer, dict) else {}, genuine


def save(saved):
    """The settings, which only this user may read."""
    new = SETTINGS.with_suffix('.new')
    with open(os.open(str(new), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
        json.dump(saved, f)
    new.replace(SETTINGS)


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
        (UNITS / (NAME + '.service')).write_text('[Unit]\nDescription=Vestigo PC Game Tool, sends play time to Vestigo\n\n[Service]\nType=oneshot\nNice=10\nNoNewPrivileges=true\nExecStart="%s" -I "%s" --run\n' % (python.replace('%', '%%'), str(SCRIPT).replace('%', '%%')))
        (UNITS / (NAME + '.timer')).write_text('[Unit]\nDescription=Vestigo PC Game Tool, sends play time to Vestigo\n\n[Timer]\nOnCalendar=*:0/10\nRandomizedDelaySec=60\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n')
        run('systemctl', '--user', 'daemon-reload')
        if run('systemctl', '--user', 'enable', '--now', NAME + '.timer').returncode == 0:
            return True
        for end in ('.service', '.timer'):
            (UNITS / (NAME + end)).unlink()
    return bool(shutil.which('crontab')) and crontab('*/10 * * * * "%s" -I "%s" --run %s' % (python.replace('%', '\\%'), str(SCRIPT).replace('%', '\\%'), CRON_MARK))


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
        status, answer, genuine = send(saved, *read_all())
    except (Problem, KeyError) as e:
        log(str(e))
        return
    if status == 410 and genuine:
        remove()
    else:
        log('Sent.' if status == 200 else 'Vestigo answered %s: %s' % (status, answer.get('error', '')))


def set_up(server, key):
    server = server.strip().rstrip('/')
    if not server.startswith(('http://', 'https://')) or not key:
        raise Problem('Copy the whole line from Vestigo, under Accounts, and paste it here again.')
    games, found = read_all()
    if not found:
        raise Problem('Heroic, Lutris and Prism Launcher were not found for this user. Play a game in one of them first, then paste the line again.')
    print('Reading your play time from %s...' % ' and '.join(filter(None, (', '.join(found[:-1]), found[-1]))))
    saved = {'server': server, 'key': hashlib.sha256(key.encode()).hexdigest()}
    status, answer, genuine = send(saved, games, found)
    if status == 401 or (status == 410 and genuine):
        raise Problem('This line is not complete, or this computer was disconnected since. Make a new line in Vestigo, under Accounts.')
    if status != 200 or not answer.get('ok'):
        raise Problem('Vestigo said: %s' % answer['error'] if answer.get('error') else
                      '%s answered, but not as Vestigo does (code %s). If a sign-in page stands in front of it, use its address at home.' % (server, status))
    if not genuine:
        raise Problem('The answer from %s was changed on its way here, so nothing was set up.' % server)
    # (this very script stays, the one the pasted line checked)
    code = Path(__file__).read_bytes()
    FOLDER.mkdir(parents=True, exist_ok=True)
    SCRIPT.write_bytes(code)
    save(saved)
    log('Set up.')
    for a in answer.get('accounts', []):
        print('  %s: %s played games' % ({'gog': 'GOG', 'epic': 'Epic'}.get(a['platform'], 'Other PC games'), a['games']))
    if start():
        print('Done. Vestigo now follows along by itself while this computer is on. You can close this window.')
    else:
        print('Your games are in Vestigo. It can\'t follow along by itself, because this system has no systemd for users and no cron.\n'
              'Have this run every ten minutes:\n  python3 -I "%s" --run' % SCRIPT)


def main(args):
    if args == ['--remove']:
        remove()
        print('Vestigo PC Game Tool is gone from this computer. What it sent stays in Vestigo.')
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
