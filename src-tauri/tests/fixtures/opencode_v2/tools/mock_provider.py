"""本機模擬 OpenAI-compatible provider，依提示詞產生文字、推理、工具呼叫與用量。"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def chunk(delta=None, finish=None, usage=None):
    body = {'id': 'chatcmpl-fixture', 'object': 'chat.completion.chunk',
            'created': 1796000000, 'model': 'probe',
            'choices': [] if usage else [{'index': 0, 'delta': delta or {}, 'finish_reason': finish}]}
    if usage:
        body['usage'] = usage
    return 'data: ' + json.dumps(body) + '\n\n'


class Endpoint(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        msgs = req.get('messages', [])
        text = json.dumps(msgs)
        last = msgs[-1] if msgs else {}
        print('request', self.path, last.get('role'), flush=True)
        usage = {'prompt_tokens': 120, 'completion_tokens': 30, 'total_tokens': 150,
                 'completion_tokens_details': {'reasoning_tokens': 5}}
        if 'FIXTURE_TOOL_PROMPT' in text and last.get('role') != 'tool':
            call = {'index': 0, 'id': 'call_fixture_read', 'type': 'function',
                    'function': {'name': 'read', 'arguments': json.dumps({'path': os.path.join(os.environ['FIXTURE_PROJECT'], 'FIXTURE_TOOL_INPUT.txt')})}}
            out = [chunk({'role': 'assistant', 'tool_calls': [call]}), chunk({}, 'tool_calls')]
            usage = {'prompt_tokens': 200, 'completion_tokens': 10, 'total_tokens': 210}
        elif 'FIXTURE_TOOL_PROMPT' in text:
            out = [chunk({'role': 'assistant', 'content': 'FIXTURE_TOOL_REPLY'}), chunk({}, 'stop')]
            usage = {'prompt_tokens': 260, 'completion_tokens': 12, 'total_tokens': 272}
        else:
            out = [chunk({'role': 'assistant', 'reasoning_content': 'FIXTURE_REASONING_SECRET'}),
                   chunk({'content': 'FIXTURE_TEXT_REPLY'}), chunk({}, 'stop')]
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        for item in out:
            self.wfile.write(item.encode())
        self.wfile.write(chunk(usage=usage).encode())
        self.wfile.write(b'data: [DONE]\n\n')


ThreadingHTTPServer(('127.0.0.1', 47653), Endpoint).serve_forever()
