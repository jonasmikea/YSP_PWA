#!/usr/bin/env python3
"""
Persistent warm yt-dlp worker for YSP PWA Server.
Imports yt_dlp ONCE at startup and serves JSON-line extract requests over stdin/stdout,
eliminating per-request Python startup + import overhead and keeping HTTP pools warm.
"""
import json
import sys
import traceback
import yt_dlp


def prune_info(info: dict, flat: bool) -> dict:
    if not isinstance(info, dict):
        return {}
    if flat:
        entries = []
        for e in info.get("entries") or []:
            if not isinstance(e, dict):
                continue
            entries.append(
                {
                    "id": e.get("id"),
                    "title": e.get("title"),
                    "channel": e.get("channel"),
                    "uploader": e.get("uploader"),
                    "duration": e.get("duration"),
                    "thumbnail": e.get("thumbnail"),
                    "thumbnails": (e.get("thumbnails") or [])[-2:],
                    "webpage_url": e.get("webpage_url"),
                    "url": e.get("url"),
                }
            )
        return {
            "title": info.get("title"),
            "uploader": info.get("uploader"),
            "channel": info.get("channel"),
            "thumbnail": info.get("thumbnail"),
            "thumbnails": (info.get("thumbnails") or [])[-2:],
            "entries": entries,
        }

    formats = []
    for f in info.get("formats") or []:
        if not isinstance(f, dict):
            continue
        formats.append(
            {
                "format_id": f.get("format_id"),
                "ext": f.get("ext"),
                "protocol": f.get("protocol"),
                "width": f.get("width"),
                "height": f.get("height"),
                "fps": f.get("fps"),
                "vcodec": f.get("vcodec"),
                "acodec": f.get("acodec"),
                "abr": f.get("abr"),
                "filesize": f.get("filesize"),
                "filesize_approx": f.get("filesize_approx"),
                "url": f.get("url"),
            }
        )

    return {
        "id": info.get("id"),
        "title": info.get("title"),
        "uploader": info.get("uploader"),
        "channel": info.get("channel"),
        "duration": info.get("duration"),
        "extractor": info.get("extractor"),
        "thumbnail": info.get("thumbnail"),
        "thumbnails": (info.get("thumbnails") or [])[-3:],
        "url": info.get("url"),
        "formats": formats,
    }


def build_ydl(flat: bool, cookies_file: str | None, impersonate: bool) -> yt_dlp.YoutubeDL:
    opts: dict = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "ignoreerrors": bool(flat),
        "noplaylist": not flat,
        "extract_flat": "in_playlist" if flat else False,
        "extractor_args": {
            "youtube": {
                "skip": ["hls", "dash", "translated_subs"],
            }
        },
    }
    if cookies_file:
        opts["cookiefile"] = cookies_file
    if impersonate:
        try:
            from yt_dlp.networking.impersonate import ImpersonateTarget
            opts["impersonate"] = ImpersonateTarget.from_str("chrome")
        except Exception:
            pass
    return yt_dlp.YoutubeDL(opts)


def main() -> None:
    single_ydl = None
    flat_ydl = None
    last_cookies = None

    sys.stdout.write(json.dumps({"ready": True, "version": yt_dlp.version.__version__}) + "\n")
    sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            url = str(req.get("url") or "")
            mode = req.get("mode", "single")
            cookies_file = req.get("cookiesFile") or None
            impersonate = bool(req.get("impersonate", False))

            if cookies_file != last_cookies:
                single_ydl = None
                flat_ydl = None
                last_cookies = cookies_file

            if mode == "playlist":
                if flat_ydl is None:
                    flat_ydl = build_ydl(True, cookies_file, False)
                info = flat_ydl.extract_info(url, download=False)
                out = {"id": req_id, "ok": True, "data": prune_info(info, True)}
            else:
                if impersonate:
                    ydl = build_ydl(False, cookies_file, True)
                    info = ydl.extract_info(url, download=False)
                else:
                    if single_ydl is None:
                        single_ydl = build_ydl(False, cookies_file, False)
                    info = single_ydl.extract_info(url, download=False)
                out = {"id": req_id, "ok": True, "data": prune_info(info, False)}
        except Exception as exc:
            out = {
                "id": req_id,
                "ok": False,
                "error": str(exc) or traceback.format_exc(limit=2),
            }

        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
