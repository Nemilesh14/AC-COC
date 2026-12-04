"""Install the Council service and controls into an existing AC IDE Workspace Home."""
import json
import argparse
import os
import tempfile
import hashlib
import base64
from pathlib import Path

src = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('executable',type=Path)
args = parser.parse_args()
exe=args.executable.resolve(strict=True)
if exe.name not in ('AC IDE.exe', 'AC Council Studio.exe'):
    parser.error('Select AC IDE.exe or AC Council Studio.exe in the extracted installation.')
app=exe.parent/'resources/app'
home=app/'extensions/ac-workspace'
controller=home/'extension.cjs'
page=home/'media/index.html'
bundle=home/'media/app.js'
marker='<!-- ac-council-home -->'
def read(p):return p.read_bytes().decode('utf-8')
def once(s,old,new):
    if s.count(old)!=1:raise ValueError('Unexpected AC Workspace layout. Cannot locate '+old[:60])
    return s.replace(old,new,1)
html=read(page)
js=read(bundle)
host=read(controller)
if marker not in html:
    html=once(html,'<main>','<main>'+marker+'{{COUNCIL_MARKUP}}<!-- end-ac-council-home -->')
    html=once(html,'<div class="aside-label">WORKSPACE','<a href="#council" style="display:block;padding:10px;color:var(--vscode-textLink-foreground)">AI Council</a><div class="aside-label">WORKSPACE')
    html=once(html,'</head>','<style nonce="{{NONCE}}">{{COUNCIL_CSS}}</style></head>')
    html=once(html,'<script nonce="{{NONCE}}" src="{{app.js}}">','<script nonce="{{NONCE}}">window.acCouncilHost=acquireVsCodeApi();</script><script nonce="{{NONCE}}" src="{{app.js}}">')
    html=once(html,'</body>','<script nonce="{{NONCE}}">{{COUNCIL_JS}}</script></body>')
    js=once(js,'acquireVsCodeApi()','window.acCouncilHost')
    host=once(host,'  html=html.replaceAll','  const councilRoot=path.join(context.extensionPath,"../../ac-council");\n  for(const [tag,file] of [["MARKUP","home.html"],["CSS","home.css"],["JS","home.js"]]) html=html.replace("{{COUNCIL_"+tag+"}}",()=>require("node:fs").readFileSync(path.join(councilRoot,"ui",file),"utf8"));\n  require(path.join(councilRoot,"runtime","home.cjs")).attach(vscode,context,panel);\n  html=html.replaceAll')
else:
    if 'ac-council' not in host or 'window.acCouncilHost' not in js:raise ValueError('Incomplete previous integration.')
if 'const readCouncilUi' not in host:
    previous = '  for(const [tag,file] of [["MARKUP","home.html"],["CSS","home.css"],["JS","home.js"]]) html=html.replace("{{COUNCIL_"+tag+"}}",()=>require("node:fs").readFileSync(path.join(councilRoot,"ui",file),"utf8"));'
    host = once(host, previous, """  const readCouncilUi = file => require("node:fs").readFileSync(path.join(councilRoot, "ui", file), "utf8");
  const councilMarkup = readCouncilUi("home.html").replace("{{COUNCIL_REVIEW}}", () => readCouncilUi("review.html"));
  html = html.replace("{{COUNCIL_MARKUP}}", () => councilMarkup)
    .replace("{{COUNCIL_CSS}}", () => [readCouncilUi("review.css"), readCouncilUi("home.css")].join("\\n"))
    .replace("{{COUNCIL_JS}}", () => [readCouncilUi("review.js"), readCouncilUi("home.js")].join("\\n;\\n"));""")
# Both renderer hosts share the same artwork and planning controls.
if 'readCouncilUi("stronghold.svg")' not in host:
    host = once(host, '() => readCouncilUi("review.html"));',
                '() => readCouncilUi("review.html")).replace("{{COUNCIL_LANDSCAPE}}", () => readCouncilUi("stronghold.svg"));')
    host = once(host, '[readCouncilUi("review.css"), readCouncilUi("home.css")]',
                '[readCouncilUi("review.css"), readCouncilUi("home.css"), readCouncilUi("warroom.css"), readCouncilUi("workspace.css")]')
    host = once(host, '[readCouncilUi("review.js"), readCouncilUi("home.js")]',
                '[readCouncilUi("review.js"), readCouncilUi("home.js"), readCouncilUi("warroom.js")]')
if "'ac.council'" not in host:
    host = once(host, "vscode.commands.registerCommand('ac.home',",
                "vscode.commands.registerCommand('ac.council',()=>showHome()),vscode.commands.registerCommand('ac.home',")
if "showAppearance ? 'appearance' : 'openCouncil'" not in host:
    host = once(host, "if(showAppearance) panel.webview.postMessage({type:'appearance'}); return;",
                "await panel.webview.postMessage({type:showAppearance ? 'appearance' : 'openCouncil'}); return;")
if "message.type==='councilView'" not in host:
    host = once(host, "createWebviewPanel('ac.workspace','Workspace Home'", "createWebviewPanel('ac.workspace','AI Council'")
    host = once(host, "      else if(message.type==='action'", """      else if(message.type==='councilView' && panel) panel.title = message.open ? 'AI Council' : 'Workspace Home';
      else if(message.type==='action'""")
# Register Graphite alongside the original themes so the native theme picker can restore them.
manifest_path = home / 'package.json'
manifest_text = read(manifest_path)
manifest = json.loads(manifest_text)
contribution = {'label': 'AC Graphite', 'uiTheme': 'vs-dark', 'path': './themes/graphite.json'}
themes = manifest['contributes']['themes']
if contribution not in themes:
    themes.append(contribution)
commands = manifest['contributes']['commands']
if exe.name == 'AC Council Studio.exe':
    manifest['contributes'].setdefault('configurationDefaults', {}).update({
        'window.controlsStyle': 'custom', 'window.menuStyle': 'custom'
    })
if not any(item['command'] == 'ac.council' for item in commands):
    commands.append({'command':'ac.council', 'title':'AC IDE: Open AI Council'})
if manifest != json.loads(manifest_text):
    manifest_text = json.dumps(manifest, indent=2, ensure_ascii=False) + '\n'
if "const darkTheme =" not in host:
    host = once(host, "  await workbench.update('preferredLightColorTheme'", """  const darkTheme = workbench.get('preferredDarkColorTheme') === 'AC Graphite' || workbench.get('colorTheme') === 'AC Graphite' ? 'AC Graphite' : 'AC Nightfall';
  await workbench.update('preferredLightColorTheme'""")
    host = once(host, "'preferredDarkColorTheme','AC Nightfall'", "'preferredDarkColorTheme',darkTheme")
    host = host.replace("?'AC Daylight':'AC Nightfall'", "?'AC Daylight':darkTheme")
# Keep extension-owned workspace commands and user-selected appearance presets.
html = (html.replace('Your workspace.<br><span>Your AI council.</span>', 'Workspace home')
        .replace('<i data-lucide="messages-square"></i>', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 4h13v10H9l-5 4v-4H3Zm16 4h2v11h-3v2l-4-3h-3"/></svg>')
        .replace('START SOMETHING <span>01 — 03</span>', 'Workspace actions')
        .replace('A fresh page for your code.', 'Create an untitled file.')
        .replace('Back to the work that matters.', 'Choose a recently opened folder.')
        .replace('Make the space your own', 'Appearance')
        .replace('System theme. Your choice of colors.', 'Set the color mode and accents.'))
outputs = {home / 'themes' / 'graphite.json': read(src/'themes'/'graphite.json'),
           manifest_path: manifest_text, controller: host, bundle: js, page: html}
if "const setCouncilWindow =" not in host:
    host = once(host, "  panel.onDidDispose(()=>{panel=undefined;},null,context.subscriptions);", """  const currentPanel = panel;
  let inCouncil = true;
  const setCouncilWindow = visible => vscode.commands.executeCommand('_acCouncil.window', visible);
  currentPanel.onDidChangeViewState(() => setCouncilWindow(currentPanel.active && inCouncil));
  currentPanel.onDidDispose(() => { panel = undefined; void setCouncilWindow(false); }, null, context.subscriptions);""")
    host = once(host, "else if(message.type==='councilView' && panel) panel.title = message.open ? 'AI Council' : 'Workspace Home';",
                """else if(message.type==='councilView' && panel) {
        inCouncil = message.open;
        panel.title = inCouncil ? 'AI Council' : 'Workspace Home';
        await setCouncilWindow(panel.active && inCouncil);
      }""")
    host = once(host, "else if(message.type==='action' && allowed[message.action]) await vscode.commands.executeCommand(allowed[message.action]);",
                """else if(message.type==='action' && allowed[message.action]) {
        if (['explorer','extensions','terminal','git','search','debug','commands','manageTrust','settings'].includes(message.action)) {
          await setCouncilWindow(false);
        }
        await vscode.commands.executeCommand(allowed[message.action]);
      }""")
    host = once(host, "const allowed = {", "const allowed = {\n  manageTrust:'workbench.trust.manage',")
    host = once(host, "type:'state', appearance:appearance()", "type:'state', workspaceTrusted:vscode.workspace.isTrusted, appearance:appearance()")
if '  panel.webview.html=html;\n' in host:
    host = once(host, '  panel.webview.html=html;\n', '')
    host = once(host, '},null,context.subscriptions);\n}\nasync function rememberFolders',
                '},null,context.subscriptions);\n  currentPanel.webview.html=html;\n}\nasync function rememberFolders')
outputs[controller] = host

# The built-in webview lives in an overlay outside the editor grid. Expanding
# that overlay preserves the user's editor layout and native dialog layers.
workbench_path = 'vs/workbench/workbench.desktop.main.js'
workbench_file = app / 'out' / workbench_path
renderer = read(workbench_file)
begin = '/* ac-council-window:begin */'
end = '/* ac-council-window:end */'
def install_block(text, content, anchor=None):
    block = begin + '\n' + content + '\n' + end
    if begin in text:
        left, remainder = text.split(begin, 1)
        _, right = remainder.split(end, 1)
        return left + block + right
    return once(text, anchor, block + '\n' + anchor) if anchor else text + '\n' + block + '\n'

handler = read(src / 'workbench/council-window.js')
renderer = install_block(renderer, 'Ke.registerCommand("_acCouncil.window",\n' + handler + '\n);',
                         'Ke.registerCommand({id:"getContextKeyInfo"')
outputs[workbench_file] = renderer
shell_css = app / 'out/vs/code/electron-browser/workbench/ac-shell.css'
outputs[shell_css] = install_block(read(shell_css), read(src / 'workbench/council-window.css'))
product_file = app / 'product.json'
product = json.loads(read(product_file))
checksum = base64.b64encode(hashlib.sha256(renderer.encode('utf8')).digest()).decode().rstrip('=')
product['checksums'][workbench_path] = checksum
if product != json.loads(read(product_file)):
    outputs[product_file] = json.dumps(product, indent=2, ensure_ascii=False) + '\n'
if exe.name == 'AC Council Studio.exe':
    # Studio also ships the original project-run extension. Its local API and
    # earlier history are still available from a dedicated palette command.
    project_ext = app / 'extensions' / 'ai-council'
    outputs[project_ext/'README.md'] = read(src/'build/ai-council/README.md')
    outputs[project_ext/'panel.html'] = read(src/'build/ai-council/panel.html')
    entry = project_ext / 'extension.js'
    project_host = read(entry)
    if "'aiCouncil.openProjectRuns'" not in project_host:
        project_host = once(project_host, "v.commands.registerCommand('aiCouncil.open',()=>open().catch(fail))",
                            "v.commands.registerCommand('aiCouncil.open',()=>v.commands.executeCommand('ac.council')),"
                            "v.commands.registerCommand('aiCouncil.openProjectRuns',()=>open().catch(fail))")
    outputs[entry] = project_host
    project_manifest_path = project_ext / 'package.json'
    project_manifest = json.loads(read(project_manifest_path))
    project_commands = project_manifest['contributes']['commands']
    if not any(item['command'] == 'aiCouncil.openProjectRuns' for item in project_commands):
        project_commands.append({'command':'aiCouncil.openProjectRuns','title':'AI Council: Open Project Run History and API'})
        outputs[project_manifest_path] = json.dumps(project_manifest, indent=2) + '\n'
    # Use one sidebar entry and keep Studio's dashboard shortcut.
    duplicate = '<button data-action="council"><i data-lucide="messages-square"></i>AI Council</button>'
    outputs[page] = html.replace(duplicate, '', 1)
    # Studio starts its own Electron window. AC IDE keeps the extension entry point.
    desktop = app/'ac-council'/'desktop'
    desktop.mkdir(parents=True, exist_ok=True)
    for file in ('main.cjs','preload.cjs','window.js','live.js','live.css'):
        outputs[desktop/file] = read(src/'desktop'/file)
    markup = read(src/'ui/home.html').replace('{{COUNCIL_REVIEW}}', read(src/'ui/review.html'))
    markup = markup.replace('{{COUNCIL_LANDSCAPE}}', read(src/'ui/stronghold.svg'))
    markup = '\n'.join(line for line in markup.splitlines() if 'data-action="extensions"' not in line and 'data-action="commands"' not in line)
    markup = markup.replace('title="Open project in the editor"', 'title="Open project folder"').replace('#cc-i-editor"', '#cc-i-folder"')
    markup = markup.replace('title="Commands" aria-label="Commands"', 'title="Council settings" aria-label="Council settings"')
    markup = markup.replace('Restricted Mode · Manage workspace trust', 'Trust this project')
    head, tail = markup.rsplit('</section>', 1)
    markup = head + '''<dialog id="cc-desktop-dialog" aria-labelledby="cc-desktop-heading">
      <form method="dialog"><h2 id="cc-desktop-heading"></h2><div id="cc-desktop-fields"></div>
      <p id="cc-desktop-error" role="status"></p><footer><button value="accept">Continue</button>
      <button value="cancel">Close</button></footer></form></dialog></section>''' + tail
    outputs[desktop/'index.html'] = read(src/'desktop/index.html').replace('{{COUNCIL}}', markup)
    metadata = app/'package.json'
    package = json.loads(read(metadata))
    package['main'] = './ac-council/desktop/main.cjs'
    outputs[metadata] = json.dumps(package, indent=2, ensure_ascii=False) + '\n'
for part in ('runtime','ui'):
    dest=app/'ac-council'/part
    dest.mkdir(parents=True,exist_ok=True)
    for source in (src/part).iterdir():
        if source.is_file():outputs[dest/source.name] = source.read_bytes()
# Bundled agent CLIs (Codex, Gemini). Install them first with `npm install` in ./agents.
agents_src = src / 'agents'
if (agents_src / 'node_modules').is_dir():
    import shutil
    agents_dest = app / 'ac-council' / 'agents'
    lock = agents_src / 'package-lock.json'
    stamp = agents_dest / '.installed-lock'
    if not stamp.exists() or (lock.exists() and stamp.read_bytes() != lock.read_bytes()):
        shutil.copytree(agents_src, agents_dest, dirs_exist_ok=True)
        if lock.exists(): stamp.write_bytes(lock.read_bytes())
else:
    print('Note: agents/node_modules is missing. Run `npm install` in ./agents to bundle Codex and Gemini CLIs.')
for dest,content in outputs.items():
    data = content.encode('utf8') if isinstance(content, str) else content
    if not dest.exists() or dest.read_bytes()!=data:
        with tempfile.NamedTemporaryFile(dir=dest.parent,delete=False) as f:
            f.write(data); tmp=f.name
        os.replace(tmp,dest)
print('Council integrated into '+str(exe))
