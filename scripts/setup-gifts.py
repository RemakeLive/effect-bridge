"""Install only the pinned TikTok LIVE gifts. No event-supplied links or scripts."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from urllib.request import urlopen
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
web = root / "web"
cache = root / "target" / "probes" / "common"
output = web / "live-gifts"


def verified(path, url, digest):
    if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
        return
    with urlopen(url, timeout=40) as response:
        data = response.read(4 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected bytes for {path.name}. Verify the TikTok catalog before updating.")
    path.write_bytes(data)


def main():
    entries = json.loads((web / "tiktok-gifts.json").read_text())
    cache.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True, exist_ok=True)
    for entry in entries:
        print(f"Preparing {entry['name']} ({entry['id']})", flush=True)
        verified(output / f"{entry['id']}.webp", entry["icon"], entry["icon_sha256"])
        if entry["type"] == 1:
            continue
        archive = cache / f"{entry['primary_effect_id']}.zip"
        verified(archive, entry["archive"], entry["sha256"])
        if entry["id"] == 7934:
            # Only this verified revision has the Aniseq_1675423930 scene.
            # Both its face and screen sprites reference the same sequence.
            folder = output / "7934"
            folder.mkdir(exist_ok=True)
            with ZipFile(archive) as packet:
                for index in range(entry["sequence"]["frames"]):
                    name = f"AmazingFeature/Aniseq_1675423930/Aniseq_1675423930_{index:03}.png"
                    (folder / f"{index:03}.png").write_bytes(packet.read(name))
        if entry["type"] == 2:
            with ZipFile(archive) as packet:
                video = json.loads(packet.read("config.json"))["portrait"]
                if (video["has_audio"] or video["rgbFrame"] != [0, 0, 720, 1280]
                        or video["aFrame"] != [720, 0, 720, 1280] or video["f"] != 116):
                    raise ValueError("Unsupported AlphaPlayer layout")
                (output / "7168.mp4").write_bytes(packet.read("output.mp4"))
    subprocess.run([sys.executable, str(root / "scripts/gift-mesh.py"), str(cache), str(output)],
                   check=True)
    (output / "catalog.json").write_text(json.dumps(entries, indent=2) + "\n")


if __name__ == "__main__":
    main()
