"""Internal HR-to-verifier API. Never expose this port directly to mobile clients."""
import hmac
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from engine import FaceEngine
from errors import FaceError
from settings import MAX_BODY_BYTES, Settings


class ImageRequest(BaseModel):
    model_config = ConfigDict(extra='forbid', hide_input_in_errors=True)
    imageBase64: str = Field(min_length=1, max_length=5_592_408)
    requireLiveness: StrictBool = False


class StoredTemplate(BaseModel):
    model_config = ConfigDict(extra='forbid', hide_input_in_errors=True)
    modelVersion: str = Field(min_length=1, max_length=128)
    encoding: Literal['float32-le-base64']
    dimensions: Literal[128]
    data: str = Field(min_length=684, max_length=684)


class VerifyRequest(ImageRequest):
    template: StoredTemplate
    requireLiveness: StrictBool = True


class InternalBoundary:
    """Authenticate before reading uploads; cap even chunked requests in memory."""
    def __init__(self, app, token):
        self.app = app
        self.authorization = ('Bearer ' + token).encode('utf-8')

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            await self.app(scope, receive, send)
            return
        headers = scope.get('headers', [])
        if scope['path'] != '/health':
            authorization = [value for key, value in headers if key == b'authorization']
            if len(authorization) != 1 or not hmac.compare_digest(authorization[0], self.authorization):
                await self.reject(scope, receive, send, 401, 'UNAUTHORIZED', 'Valid service authentication is required.')
                return
        length_headers = [value for key, value in headers if key == b'content-length']
        if length_headers:
            try:
                length = int(length_headers[0])
            except ValueError:
                length = -1
            if len(length_headers) != 1 or length < 0 or length > MAX_BODY_BYTES:
                await self.reject(scope, receive, send, 413, 'BODY_TOO_LARGE', 'Request body exceeds the limit.')
                return
        body = bytearray()
        while True:
            message = await receive()
            if message['type'] == 'http.disconnect':
                return
            if message['type'] != 'http.request':
                continue
            chunk = message.get('body', b'')
            if len(body) + len(chunk) > MAX_BODY_BYTES:
                await self.reject(scope, receive, send, 413, 'BODY_TOO_LARGE', 'Request body exceeds the limit.')
                return
            body.extend(chunk)
            if not message.get('more_body', False):
                break
        delivered = False

        async def buffered_receive():
            nonlocal delivered
            if delivered:
                return {'type': 'http.disconnect'}
            delivered = True
            return {'type': 'http.request', 'body': bytes(body), 'more_body': False}

        await self.app(scope, buffered_receive, send)

    @staticmethod
    async def reject(scope, receive, send, status, code, message):
        response = JSONResponse({'error': {'code': code, 'message': message}}, status_code=status,
                                headers={'Cache-Control': 'no-store'})
        await response(scope, receive, send)


def create_app(settings=None, engine=None):
    settings = settings or Settings.from_env()
    engine = engine or FaceEngine(settings)
    api = FastAPI(title='WorkPass internal face verifier', docs_url=None,
                  redoc_url=None, openapi_url=None)
    api.add_middleware(InternalBoundary, token=settings.token)
    api.state.engine = engine

    @api.exception_handler(FaceError)
    async def face_error(_request: Request, error: FaceError):
        return JSONResponse({'error': {'code': error.code, 'message': error.message}},
                            status_code=error.status, headers={'Cache-Control': 'no-store'})

    @api.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, _error: RequestValidationError):
        # FastAPI's default validation details echo input; photographs must not leak.
        return JSONResponse({'error': {'code': 'INVALID_REQUEST', 'message': 'Request fields are invalid.'}},
                            status_code=422, headers={'Cache-Control': 'no-store'})

    @api.exception_handler(Exception)
    async def unexpected_error(_request: Request, _error: Exception):
        # Avoid serialization of exception locals/photographs/embeddings.
        return JSONResponse({'error': {'code': 'SERVICE_ERROR', 'message': 'Face service could not complete the request.'}},
                            status_code=503, headers={'Cache-Control': 'no-store'})

    @api.get('/health')
    def health():
        state = engine.health()
        return JSONResponse(state, status_code=200 if state['ready'] else 503,
                            headers={'Cache-Control': 'no-store'})

    @api.post('/v1/templates')
    def templates(payload: ImageRequest):
        result = engine.template(payload.imageBase64, payload.requireLiveness)
        return JSONResponse(result, headers={'Cache-Control': 'no-store'})

    @api.post('/v1/verify')
    def verify(payload: VerifyRequest):
        result = engine.verify(payload.imageBase64, payload.template.model_dump(), payload.requireLiveness)
        return JSONResponse(result, headers={'Cache-Control': 'no-store'})

    return api
