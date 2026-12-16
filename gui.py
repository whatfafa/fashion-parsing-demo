"""Local browser interface. Run python gui.py --open from any directory."""
import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import traceback
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener
import uuid
import webbrowser

from PIL import Image, ImageOps, UnidentifiedImageError

ROOT = Path(__file__).resolve().parent
EXAMPLES = {"runway": "时装秀队列", "uniform": "海军制服", "flight": "飞行服", "scarf": "蓝色围巾"}
ARTIFACTS = {"labels.png", "reviewed_labels.png", "overlay.jpg", "reviewed.jpg", "comparison.jpg", "person.png", "metrics.json"}
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg",
         ".png": "image/png", ".json": "application/json; charset=utf-8"}
MAX_BYTES = 16 * 1024 * 1024


def describe(key, title, results):
    return {"id": key, "title": title, "base": "/media/" + key + "/",
            "metrics": json.loads((results / "metrics.json").read_text(encoding="utf-8"))}


class Studio:
    def __init__(self, temp, clothes_model, course_weights, flip=False):
        self.flip = flip
        self.course_weights = course_weights
        self.temp = Path(temp)
        self.clothes_model = clothes_model
        self.lock = threading.Lock()
        self.model = None

    def predict(self, key):
        import torch
        from demo import FashionDemo, MODEL, REVISION
        from huggingface_hub.constants import HF_HUB_CACHE
        if self.model is None:
            torch.set_num_threads(min(4, torch.get_num_threads()))
            cache = Path(HF_HUB_CACHE) / ("models--" + MODEL.replace("/", "--")) / "snapshots" / REVISION
            cached = all((cache / n).is_file() for n in
                         ("config.json", "preprocessor_config.json", "model.safetensors"))
            local = self.clothes_model or (str(cache) if cached else None)
            self.model = FashionDemo("cpu", local, self.course_weights, self.flip)
        directory = self.temp / key
        self.model.run(directory / "original.png", directory, 0.70)
        return describe(key, "上传图像", directory / "original")

    def media(self, key, file):
        if key in EXAMPLES:
            if file == "input":
                return ROOT / "examples" / (key + ".jpg")
            if file in ARTIFACTS:
                return ROOT / "results" / key / file
        elif len(key) == 32 and all(ch in "0123456789abcdef" for ch in key):
            directory = self.temp / key
            if file == "input":
                return directory / "original.png"
            if file in ARTIFACTS:
                return directory / "original" / file
        return None


class LocalServer(ThreadingHTTPServer):
    allow_reuse_address = False
    allow_reuse_port = False


class Page(BaseHTTPRequestHandler):
    def payload(self, data, typ, status=200):
        self.send_response(status)
        self.send_header("Content-Type", typ)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def reply(self, data, status=200):
        self.payload(json.dumps(data, ensure_ascii=False).encode(), TYPES[".json"], status)

    def do_GET(self):
        route = urlsplit(self.path).path
        if route == "/api/status":
            return self.reply({"service": "fashion-parsing-demo", "course_head": bool(self.server.studio.course_weights),
                              "flip": self.server.studio.flip, "course_weight_sha256": self.server.course_digest})
        if route == "/api/flip":
            path = ROOT / "training" / "flip_512.json"
            if not path.is_file():
                return self.reply({"error": "尚未运行翻转实验"}, 404)
            report = json.loads(path.read_text(encoding="utf8"))
            changes = ROOT / "data" / "ccp" / "flip_512_previews" / "changes.json"
            report["preview_changes"] = json.loads(changes.read_text()) if changes.is_file() else {}
            return self.reply(report)
        if route == "/api/experiments":
            runs = {}
            for kind in ("context", "point_mlp", "linear_512"):
                path = ROOT / "training" / kind / "metrics.json"
                if path.is_file():
                    report = json.loads(path.read_text(encoding="utf8"))
                    folder = ROOT / "data" / "ccp" / (kind + "_previews")
                    report["preview_ids"] = [p.stem for p in sorted(folder.glob("[0-9][0-9][0-9][0-9].jpg"))]
                    changes = folder / "changes.json"
                    report["preview_changes"] = json.loads(changes.read_text()) if changes.is_file() else {}
                    runs[kind] = report
            return self.reply(runs)
        if route in ("/training/metrics.json", "/training/cleaning.json"):
            path = ROOT / route.lstrip("/")
            return self.payload(path.read_bytes(), TYPES[".json"])
        if route == "/api/test-previews":
            folder = ROOT / "data" / "ccp" / "previews"
            return self.reply([p.stem for p in sorted(folder.glob("[0-9][0-9][0-9][0-9].jpg"))])
        preview_routes = {"/test-preview/": "previews", "/context-preview/": "context_previews",
                          "/linear_512-preview/": "linear_512_previews", "/flip_512-preview/": "flip_512_previews"}
        for prefix, folder in preview_routes.items():
            if not route.startswith(prefix):
                continue
            name = route[len(prefix):]
            if len(name) == 8 and name[:4].isdigit() and name.endswith(".jpg"):
                path = ROOT / "data" / "ccp" / folder / name
                if path.is_file():
                    return self.payload(path.read_bytes(), TYPES[".jpg"])
            return self.reply({"error": "样图不存在"}, 404)
        if route == "/api/examples":
            return self.reply([describe(k, v, ROOT / "results" / k) for k, v in EXAMPLES.items()])
        files = {"/":"index.html", "/training":"training.html", "/app.css":"app.css", "/app.js":"app.js",
                 "/garments.js":"garments.js", "/workshop.js":"workshop.js"}
        if route in files:
            p = ROOT / "web" / files[route]
        else:
            parts = route.split("/")
            p = self.server.studio.media(*parts[2:]) if len(parts) == 4 and parts[1] == "media" else None
        if not p or not p.is_file():
            return self.reply({"error":"文件不存在"}, 404)
        self.payload(p.read_bytes(), TYPES[p.suffix])

    def do_POST(self):
        if self.path != "/api/analyze":
            return self.reply({"error":"页面不存在"}, 404)
        if self.headers.get("Host") not in self.server.local_hosts or (
            self.headers.get("Origin") and self.headers["Origin"] != "http://" + self.headers["Host"]
        ):
            return self.reply({"error":"请在本机工作台上传图片。"}, 403)
        if self.headers.get("Content-Type") != "application/octet-stream":
            return self.reply({"error":"请选择图片文件。"}, 415)
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            size = 0
        if not 0 < size <= MAX_BYTES:
            return self.reply({"error":"请选择 16 MB 以内的非空图片。"}, 413)
        studio = self.server.studio
        if not studio.lock.acquire(blocking=False):
            return self.reply({"error":"另一个分析正在运行，请稍后再试。"}, 409)
        try:
            import io
            key = uuid.uuid4().hex
            directory = studio.temp / key
            try:
                with Image.open(io.BytesIO(self.rfile.read(size))) as src:
                    if src.format not in {"PNG","JPEG","WEBP"} or src.width * src.height > 32_000_000:
                        return self.reply({"error":"请使用 3200 万像素以内的 JPG、PNG 或 WebP 图片。"}, 422)
                    image = ImageOps.exif_transpose(src).convert("RGB")
                    image.thumbnail((1600,1600),Image.Resampling.LANCZOS)
                    directory.mkdir()
                    image.save(directory / "original.png")
            except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError):
                return self.reply({"error":"图片无法读取，请选择完整的 JPG、PNG 或 WebP 文件。"}, 422)
            try:
                result = studio.predict(key)
            except Exception:
                traceback.print_exc()
                return self.reply({"error":"模型加载或推理失败。请检查依赖和权重，或用 --clothes-model 指定本地权重目录后重启。"}, 503)
            self.reply(result)
        finally:
            studio.lock.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8650)
    parser.add_argument("--open", action="store_true", help="Open the studio in the default browser")
    parser.add_argument("--clothes-model", help="Local SegFormer checkpoint directory")
    parser.add_argument("--course-head", type=Path, help="Use a trained CCP head for uploads")
    parser.add_argument("--flip", action="store_true", help="Average original and mirrored garment predictions")
    args = parser.parse_args()
    if args.course_head and not args.course_head.is_file():
        parser.error("Course head file not found")
    digest = None
    if args.course_head:
        with args.course_head.open("rb") as weights:
            digest = hashlib.file_digest(weights, "sha256").hexdigest()
    addr = f"http://127.0.0.1:{args.port}"
    try:
        server = LocalServer(("127.0.0.1",args.port), Page)
    except OSError as error:
        try:
            with build_opener(ProxyHandler({})).open(addr + "/api/status", timeout=2) as r:
                status = json.load(r)
                existing = (status.get("service") == "fashion-parsing-demo"
                            and bool(status.get("flip")) == args.flip
                            and status.get("course_weight_sha256") == digest
                            and bool(status.get("course_head")) == bool(args.course_head))
        except Exception:
            existing = False
        if not existing:
            parser.exit(1, f"Port {args.port} unavailable: {error}\n")
        if args.open:
            webbrowser.open(addr)
        print(addr)
        return
    with server, TemporaryDirectory(prefix="fashion-studio-") as temp:
        server.course_digest = digest
        server.local_hosts = {f"{host}:{server.server_port}" for host in ("127.0.0.1","localhost")}
        server.studio = Studio(temp,args.clothes_model,args.course_head,args.flip)
        print(addr,flush=True)
        if args.open:
            webbrowser.open(addr)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
