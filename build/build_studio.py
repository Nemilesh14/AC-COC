"""Build a standalone Windows workbench from the supplied AC IDE portable archive."""
import argparse
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path, PurePosixPath

parser = argparse.ArgumentParser()
parser.add_argument('archive', type=Path)
parser.add_argument('output', type=Path)
args = parser.parse_args()
out = args.output.resolve()
out.mkdir(parents=True, exist_ok=False)
with zipfile.ZipFile(args.archive) as archive:
    for item in archive.infolist():
        parts = PurePosixPath(item.filename).parts
        if not parts or parts[0] != 'AC IDE' or any(x in ('.','..') or ':' in x or '\\' in x for x in parts):
            raise ValueError('Unexpected archive entry')
        dest = out.joinpath(*parts[1:])
        if item.is_dir():
            dest.mkdir(exist_ok=True, parents=True)
        else:
            dest.parent.mkdir(exist_ok=True, parents=True)
            with archive.open(item) as source, dest.open('wb') as target:
                shutil.copyfileobj(source,target)

app = out/'resources/app'
product = app/'product.json'
config = json.loads(product.read_text(encoding='utf-8-sig'))
config.update(nameShort='AC Council Studio', nameLong='AC Council Studio', applicationName='ac-council-studio',
              dataFolderName='.ac-council-studio', sharedDataFolderName='.ac-council-studio-shared',
              win32MutexName='ac-council-studio', win32DirName='AC Council Studio', win32ShellNameShort='AC Council Studio',
              win32NameVersion='AC Council Studio',win32RegValueName='ACCouncilStudio',urlProtocol='ac-council-studio')
config.pop('updateUrl',None)
product.write_text(json.dumps(config,indent=2),encoding='utf8')
(out/'AC IDE.exe').rename(out/'AC Council Studio.exe')
(out/'AC IDE.VisualElementsManifest.xml').rename(out/'AC Council Studio.VisualElementsManifest.xml')

def edit(file, old, new):
    text=file.read_text(encoding='utf-8-sig')
    if old not in text: raise ValueError('Base build changed: '+str(file))
    file.write_text(text.replace(old,new),encoding='utf8')

cli=out/'bin/ac-ide.cmd'
edit(cli,'AC IDE.exe','AC Council Studio.exe')
cli.rename(out/'bin/ac-council-studio.cmd')
sh=out/'bin/ac-ide'
edit(sh,'NAME="VSCodium"','NAME="AC Council Studio"')
edit(sh,'APP_NAME="ac-ide"','APP_NAME="ac-council-studio"')
sh.rename(out/'bin/ac-council-studio')

ext=app/'extensions'
source=Path(__file__).resolve().parent/'ai-council'
dest=ext/'ai-council'
dest.mkdir()
for name in ['package.json','panel.html','council.js','extension.js','workspace.js','providers.js','server.js','README.md']:
    shutil.copy2(source/name,dest/name)
home=ext/'ac-workspace'
edit(home/'extension.cjs',"explorer:'workbench.view.explorer'","council:'aiCouncil.open', explorer:'workbench.view.explorer'")
html=home/'media/index.html'
edit(html,'AC <b>IDE</b>','AC <b>Council Studio</b>')
edit(html,'<button data-action="explorer">','<button data-action="council"><i data-lucide="messages-square"></i>AI Council</button><button data-action="explorer">')
edit(html,'A clear space.<br><span>Your next idea.</span>','Your workspace.<br><span>Your AI council.</span>')
edit(html,'Everything you need to build, in a space that feels like you. Open your project and find your flow.','Open a Git project, choose your models, and review their proposal and tested changes in one workbench.')
edit(html,'data-action="openFile"><i data-lucide="file-code-2"></i><strong>Open a file</strong><span>Pick up where you left off.</span><small>Ctrl O','data-action="council"><i data-lucide="messages-square"></i><strong>AI Council</strong><span>Debate a request and review tested code.</span><small>OPEN COUNCIL')
(out/'data').mkdir(exist_ok=True)  # Portable product profile, including its private extension directory.
settings=out/'data/user-data/User/settings.json'
edit(settings,'${separator}AC IDE','${separator}AC Council Studio')
defaults = json.loads(settings.read_text(encoding='utf-8-sig'))
defaults['window.menuBarVisibility'] = 'toggle'
defaults['workbench.editor.showTabs'] = 'single'
settings.write_text(json.dumps(defaults, indent=2) + '\n', encoding='utf8')
installer = Path(__file__).resolve().parents[1] / 'integrate.py'
subprocess.run([sys.executable, str(installer), str(out / 'AC Council Studio.exe')], check=True)
print(out/'AC Council Studio.exe')
