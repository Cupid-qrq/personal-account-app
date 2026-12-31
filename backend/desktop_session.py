"""Per-launch desktop session; no external interface or persistent secret."""

import hmac

from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse


class DesktopSession:
    def __init__(self, app, token: str, host: str):
        self.app, self.token, self.host = app, token, host

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        request = Request(scope, receive)
        if request.headers.get('host') != self.host:
            return await JSONResponse({'detail': 'Invalid desktop host'}, status_code=403)(
                scope, receive, send
            )
        boot = '/__desktop/open/'
        if request.method == 'GET' and request.url.path.startswith(boot):
            if hmac.compare_digest(request.url.path[len(boot) :].encode(), self.token.encode()):
                response = RedirectResponse('/', status_code=303)
                response.set_cookie('atlas_desktop', self.token, httponly=True, samesite='strict')
                response.headers['Cache-Control'] = 'no-store'
                response.headers['Referrer-Policy'] = 'no-referrer'
                return await response(scope, receive, send)
        if not hmac.compare_digest(
            request.cookies.get('atlas_desktop', '').encode(), self.token.encode()
        ):
            return await JSONResponse(
                {'detail': '请从 Ledger Atlas 桌面程序打开账本。'}, status_code=401
            )(scope, receive, send)
        if (
            request.method not in ('GET', 'HEAD', 'OPTIONS')
            and request.headers.get('origin') != f'http://{self.host}'
        ):
            return await JSONResponse({'detail': '拒绝来自其他页面的写入。'}, status_code=403)(
                scope, receive, send
            )

        async def guarded_send(message):
            if message['type'] == 'http.response.start':
                headers = list(message.get('headers', []))
                headers.extend(
                    [
                        (b'cache-control', b'no-store'),
                        (b'x-frame-options', b'DENY'),
                        (b'referrer-policy', b'no-referrer'),
                    ]
                )
                message = {**message, 'headers': headers}
            await send(message)

        return await self.app(scope, receive, guarded_send)
