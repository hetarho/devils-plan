import json, sys, collections
rows = [json.loads(l) for l in open(sys.argv[1])]
ranks = collections.Counter(); kids = []; opened = []; ms = []; brk_at = []
lead_hist = collections.Counter()  # (was I count-leader at decision i) vs final first
traj = {True: collections.defaultdict(list), False: collections.defaultdict(list)}
for g in rows:
    shift = g['shift']
    for seat in range(3):
        log = g['logs'][seat]
        if not log: continue
        first = g['first'][0] == seat
        for i, e in enumerate(log):
            if e['s'] != 3: continue
            ranks[e['r']] += 1; kids.append(e['k']); opened.append(e['o']); ms.append(e['ms'])
            if e['br']: brk_at.append(e['b'])
            c = e['c']; mine = c[seat]; others = [c[j] for j in range(3) if j != seat]
            leader = mine > max(others)
            traj[first][i].append(e['v'])
            lead_hist[(i // 3, leader, first)] += 1
print('chosen rank', sorted(ranks.items()))
print('kids mean %.1f opened mean %.1f ms mean %.1f' % (sum(kids)/len(kids), sum(opened)/len(opened), sum(ms)/len(ms)))
print('break at walls built:', sorted(brk_at))
for f in (True, False):
    print('first' if f else 'not first', ' '.join('%d:%.2f' % (i, sum(v)/len(v)) for i, v in sorted(traj[f].items())))
for ph in range(6):
    s = ' '.join('%s%s=%d' % ('L' if l else '-', 'W' if w else 'x', lead_hist[(ph, l, w)]) for l in (True, False) for w in (True, False))
    print('phase', ph, s)
