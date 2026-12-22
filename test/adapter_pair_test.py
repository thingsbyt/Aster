"""No internet, GPU, PyTorch or user model required."""
import io
import sys
import threading
import json
import tempfile
import struct
import unittest
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"scripts"))
import adapter_pair as pair


def blob(tensors, adapter=True):
    def string(text):
        b=text.encode()
        return struct.pack("<Q",len(b))+b
    meta={"general.architecture":"qwen4exp"}
    if adapter:
        meta.update({"general.type":"adapter","adapter.type":"lora"})
    buff=io.BytesIO()
    buff.write(struct.pack("<4sIQQ",b"GGUF",3,len(tensors),len(meta)))
    for key,value in meta.items():
        buff.write(string(key)+struct.pack("<I",8)+string(value))
    for key in tensors:
        buff.write(string(key)+struct.pack("<IQQIQ",2,2,2,0,0))
    buff.write(bytes(96))
    return buff.getvalue()


class PairTests(unittest.TestCase):
    def test_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)
            tensors=["output.weight","blk.0.attn_qkv_gate.weight"]
            for i,tensor in enumerate(tensors):
                (p/pair.PAIR[i][1]).write_bytes(blob([tensor+".lora_a",tensor+".lora_b"]))
            base=p/"base.gguf"
            base.write_bytes(blob(tensors,False))
            pair.check_pair(p,base)
            base.write_bytes(blob([tensors[0]],False))
            with self.assertRaisesRegex(ValueError,"tensor names"):
                pair.check_pair(p,base)
            with self.assertRaisesRegex(ValueError,"adapter-only"):
                pair.verify_adapter(base,0)
            base.write_bytes(blob(["output.weight.lora_a"]))
            with self.assertRaisesRegex(ValueError,"matching"):
                pair.verify_adapter(base,0)

    def test_diagnostics(self):
        class Fake(BaseHTTPRequestHandler):
            used=[]
            ignore=False
            def log_message(self,*args):
                pass
            def send(self,x):
                b=json.dumps(x).encode()
                self.send_response(200)
                self.send_header("Content-Length",str(len(b)))
                self.end_headers()
                self.wfile.write(b)
            def do_GET(self):
                if self.path=="/v1/models":
                    return self.send({"data":[{"id":"mock"}]})
                self.send([dict(path=name,id=i,scale=0) for i,(_,name,_) in enumerate(pair.PAIR)])
            def do_POST(self):
                assert self.path=="/v1/chat/completions"
                body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                scales=[x["scale"] for x in body["lora"]]
                self.used.append(scales)
                lp=-2 if self.ignore else -2+sum(scales)
                self.send({"choices":[{"logprobs":{"content":[{"top_logprobs":[{"token":"x","logprob":lp}]}]}}]})
        with ThreadingHTTPServer(("127.0.0.1",0),Fake) as server:
            th=threading.Thread(target=server.serve_forever,daemon=True)
            th.start()
            try:
                pair.probe(server.server_port,True)
                self.assertEqual(Fake.used,[[0,0],[1,0],[0,0],[0,0],[0,0.6],[0,0]])
                Fake.ignore=True
                with self.assertRaisesRegex(ValueError,"Inconclusive"):
                    pair.probe(server.server_port,True)
            finally:
                server.shutdown()
                th.join()


if __name__=="__main__":
    unittest.main()
