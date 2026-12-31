# Build from a dedicated venv; personal data is deliberately excluded.
from PyInstaller.utils.hooks import collect_data_files, copy_metadata
from pathlib import Path
import json

project_root = Path(SPECPATH).resolve()
location = project_root / 'output' / 'build' / 'project-location.json'
location.parent.mkdir(parents=True, exist_ok=True)
location.write_text(json.dumps({'version': 1, 'project_root': str(project_root)}, ensure_ascii=False), encoding='utf-8')
datas = [('frontend/dist','frontend/dist'), ('backend/assets', 'backend/assets')] + collect_data_files('webview')
datas.append((str(location), '.'))
# These wheels keep their bundled third-party licenses under dist-info/licenses.
for name in ('pypdfium2', 'reportlab', 'pillow', 'charset-normalizer'):
    datas += copy_metadata(name)
a = Analysis(['desktop.py'], pathex=[], binaries=[], datas=datas,
             hiddenimports=['clr_loader','pythonnet','webview.platforms.edgechromium','PIL.WebPImagePlugin'],
             excludes=['matplotlib','scipy','IPython','pytest','PyQt5','PyQt6','PySide2','PySide6'],
             noarchive=False)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name='LedgerAtlas',
          debug=False, strip=False, upx=False, console=False,
          icon='desktop-assets/ledger.ico')
coll = COLLECT(exe,a.binaries,a.datas,strip=False,upx=False,name='LedgerAtlas')
