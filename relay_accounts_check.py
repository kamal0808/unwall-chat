import importlib.util,json,types,sys
# Run: python3 relay_accounts_check.py air-relay.py  (fakes claude; checks which account each folder uses)
spec=importlib.util.spec_from_file_location("relay",sys.argv[1]); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
m.CFG={"CLAUDE_CODE_OAUTH_TOKEN":"LINK","PEOPLEWIZ_CLAUDE_TOKEN":"PW"}; m.call=lambda *a,**k:None
seen=[]
def run(limited):
    def f(cmd,env,**k):
        t=env.get("CLAUDE_CODE_OAUTH_TOKEN") or env.get("CLAUDE_CONFIG_DIR"); seen.append(t)
        res="You've hit your weekly limit · resets 5:30pm" if t in limited else "ok"
        return types.SimpleNamespace(returncode=0,stdout=json.dumps({"result":res,"is_error":t in limited}),stderr="")
    m.subprocess.run=f
def go(folder,limited):
    seen.clear(); run(limited)
    try: out=m.claude("x",m.os.path.join(m.DEV,folder),"haiku")[0]
    except RuntimeError as e: out="ERR"
    return seen[:],out
assert go("topc",set())==(["LINK"],"ok")
assert go("topc",{"LINK"})==(["LINK","PW"],"ok")
assert go("dashoz",{"PW"})==(["PW"],"ERR")
assert go("apricot",set())==(["PW"],"ok")
assert go("stockup-v2-service",{"LINK"})==(["LINK"],"ERR")
m.CFG={"CLAUDE_CODE_OAUTH_TOKEN":"LINK"}
assert m.accounts("topc","sid")==[{"CLAUDE_CODE_OAUTH_TOKEN":"LINK"}]
assert m.accounts("topc",None)[1]["CLAUDE_CONFIG_DIR"].endswith(".claude-peoplewiz-info")
print("all routing checks pass")
