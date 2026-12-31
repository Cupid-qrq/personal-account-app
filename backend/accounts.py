"""Two household identities with local password storage and bounded sessions."""

import hashlib
import hmac
import json
import secrets
import threading
import time

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .config import DATA_DIR
from .storage_paths import account_file, register, registered_state

ACCOUNT_FILE = account_file(DATA_DIR)
COOKIE = 'atlas_account'
SESSION_SECONDS = 12 * 60 * 60
_sessions: dict[str, float] = {}
_lock = threading.RLock()
router = APIRouter(prefix='/api/auth')


def _read():
    if not ACCOUNT_FILE.exists():
        if ACCOUNT_FILE == account_file(DATA_DIR) and (registered_state(DATA_DIR) or {}).get(
            'has_account'
        ):
            raise HTTPException(503, f'原 Cupid 账号文件缺失，请恢复：{ACCOUNT_FILE}')
        return None
    try:
        record = json.loads(ACCOUNT_FILE.read_text(encoding='utf-8'))
        if (
            record.get('username') != 'Cupid'
            or len(bytes.fromhex(record['salt'])) != 16
            or len(bytes.fromhex(record['digest'])) != 32
        ):
            raise ValueError('Invalid account file')
        return record
    except (ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(503, '账号配置无法读取，请恢复账号文件后重试。')


def _digest(password: str, salt: str) -> str:
    return hashlib.scrypt(
        password.encode('utf-8'), salt=bytes.fromhex(salt), n=16384, r=8, p=1, dklen=32
    ).hex()


def _write(password: str):
    salt = secrets.token_hex(16)
    record = {'username': 'Cupid', 'salt': salt, 'digest': _digest(password, salt)}
    ACCOUNT_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = ACCOUNT_FILE.with_suffix('.tmp')
    temporary.write_text(json.dumps(record), encoding='utf-8')
    temporary.replace(ACCOUNT_FILE)
    if ACCOUNT_FILE == account_file(DATA_DIR) and registered_state(DATA_DIR) is not None:
        register(DATA_DIR)


def _key(token):
    return hashlib.sha256(token.encode()).hexdigest()


def is_admin(request: Request) -> bool:
    token = request.cookies.get(COOKIE, '')
    if not token:
        return False
    with _lock:
        key = _key(token)
        expiry = _sessions.get(key, 0)
        if expiry <= time.time():
            _sessions.pop(key, None)
            return False
        return True


def _login(response: Response):
    now = time.time()
    for key, expiry in list(_sessions.items()):
        if expiry <= now:
            _sessions.pop(key, None)
    while len(_sessions) >= 64:
        _sessions.pop(next(iter(_sessions)))
    token = secrets.token_urlsafe(32)
    _sessions[_key(token)] = now + SESSION_SECONDS
    response.set_cookie(
        COOKIE, token, httponly=True, samesite='strict', max_age=SESSION_SECONDS, path='/api'
    )
    response.headers['Cache-Control'] = 'no-store'
    return {'role': 'admin', 'name': 'Cupid', 'needs_setup': False}


class PasswordInput(BaseModel):
    password: str = Field(min_length=6, max_length=128)


class LoginInput(BaseModel):
    username: str = Field(default='Cupid', max_length=40)
    password: str = Field(min_length=1, max_length=128)


class ChangePasswordInput(PasswordInput):
    current_password: str = Field(min_length=1, max_length=128)


@router.get('/session')
def session(request: Request, response: Response):
    response.headers['Cache-Control'] = 'no-store'
    admin = is_admin(request)
    return {
        'role': 'admin' if admin else 'family',
        'name': 'Cupid' if admin else '家人',
        'needs_setup': _read() is None,
    }


@router.post('/setup')
def setup(body: PasswordInput, response: Response):
    with _lock:
        if _read() is not None:
            raise HTTPException(409, 'Cupid 账号已设置，请使用密码登录。')
        if not body.password.strip():
            raise HTTPException(422, '密码不能全部为空格。')
        _write(body.password)
        return _login(response)


@router.post('/login')
def login(body: LoginInput, response: Response):
    with _lock:
        record = _read()
        if record is None:
            raise HTTPException(409, '请先设置 Cupid 管理员密码。')
        if body.username.casefold() != 'cupid' or not hmac.compare_digest(
            _digest(body.password, record['salt']), record['digest']
        ):
            raise HTTPException(401, '账号或密码不正确，请重试。')
        return _login(response)


@router.post('/logout')
def logout(request: Request, response: Response):
    with _lock:
        _sessions.pop(_key(request.cookies.get(COOKIE, '')), None)
    response.delete_cookie(COOKIE, path='/api')
    return {'role': 'family', 'name': '家人', 'needs_setup': _read() is None}


@router.put('/password')
def change_password(request: Request, body: ChangePasswordInput, response: Response):
    with _lock:
        if not is_admin(request):
            raise HTTPException(403, '当前身份没有权限，请先登录 Cupid。')
        record = _read()
        if not record or not hmac.compare_digest(
            _digest(body.current_password, record['salt']), record['digest']
        ):
            raise HTTPException(401, '当前密码不正确。')
        if not body.password.strip():
            raise HTTPException(422, '密码不能全部为空格。')
        _write(body.password)
        _sessions.clear()
        return _login(response)
