"""Archive a verified Atlas build. No project files or local caches are included."""
import hashlib
import json
from pathlib import Path
import sys
import zipfile


def archive(root):
    version = (root / "marketplace/VERSION").read_text(encoding="utf-8").strip()
    cli = json.loads((root / "cli/package.json").read_text(encoding="utf-8"))
    if version != cli["version"]:
        raise ValueError("Inconsistent build versions")
    npm_package = root / f"vitalist82-atlas-{version}.tgz"
    if not npm_package.is_file():
        raise FileNotFoundError("Run npm pack on the CLI into the build directory first")
    artifacts = root / "artifacts"
    artifacts.mkdir()
    npm_package.replace(artifacts / npm_package.name)
    for name in ("skill", "marketplace"):
        folder = root / name
        output = artifacts / f"atlas-{name}-{version}.zip"
        with zipfile.ZipFile(output, "x", zipfile.ZIP_DEFLATED) as bundle:
            for file in sorted(folder.rglob("*")):
                if file.is_symlink():
                    raise ValueError("Package inputs must be regular files")
                if file.is_file():
                    bundle.write(file, file.relative_to(folder).as_posix())
        with zipfile.ZipFile(output) as bundle:
            if bundle.testzip() is not None:
                raise ValueError("Invalid archive")
    checksums = []
    for file in sorted(artifacts.iterdir()):
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        checksums.append(f"{digest}  {file.name}\n")
    (artifacts / "SHA256SUMS").write_bytes("".join(checksums).encode("ascii"))
    print("".join(checksums), end="")


if __name__ == "__main__":
    archive(Path(sys.argv[1]).resolve())
