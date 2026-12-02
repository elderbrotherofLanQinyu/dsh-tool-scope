/**
 * dsh-tool-steward —— 浏览器半侧（手写 __ModuleLoader__ bundle，不需要构建工具）。
 *
 * 注册「插件和功能管家」设置页（slot: settings.section）。
 * 0.5.0：插件归组由用户自己定 —— 插件组是一等公民，规则 = 工作区 + 勾几个组 + 手写补充。
 *
 * 语法自查：node --check lib/client.js
 */

window.__ModuleLoader__.load({
  id: 'dsh-tool-steward',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports

    var React = require('react')
    var h = React.createElement

    var API = '/api/steward'
    var NS = 'dsh-tool-steward'

    // ---- 同源接口 ---------------------------------------------------------

    function readJson(response) {
      return response.text().then(function (text) {
        var data = null
        try {
          data = text === '' ? null : JSON.parse(text)
        } catch (error) {
          throw new Error('接口返回的不是 JSON：' + text.slice(0, 120))
        }
        if (response.ok !== true) throw new Error((data && data.error) || 'HTTP ' + response.status)
        return data
      })
    }

    function apiGet(path) {
      return fetch(API + path, { cache: 'no-store' }).then(readJson)
    }

    function apiPost(path, body) {
      return fetch(API + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      }).then(readJson)
    }

    // ---- 本地判定（只给"试一试"用） ----------------------------------------

    function norm(value) {
      return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    function matchPath(pattern, value) {
      if (!pattern) return true
      var p = norm(pattern)
      var v = norm(value)
      if (p === '*' || p === '**') return true
      if (p === v) return true
      var escaped = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000')
      escaped = escaped.replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')
      try {
        return new RegExp('^' + escaped + '$').test(v)
      } catch (error) {
        return false
      }
    }

    function splitList(text) {
      return String(text || '')
        .split(',')
        .map(function (part) { return part.trim() })
        .filter(function (part) { return part !== '' })
    }

    function rowsFrom(rules) {
      return (Array.isArray(rules) ? rules : []).map(function (rule) {
        return {
          workspace: String(rule && rule.workspace ? rule.workspace : ''),
          groups: Array.isArray(rule && rule.groups) ? rule.groups.slice() : [],
          hideText: Array.isArray(rule && rule.hide) ? rule.hide.join(', ') : '',
        }
      })
    }

    function groupsFrom(groups) {
      return (Array.isArray(groups) ? groups : []).map(function (group) {
        return {
          id: String(group && group.id ? group.id : ''),
          label: String(group && group.label ? group.label : ''),
          patternsText: Array.isArray(group && group.patterns) ? group.patterns.join(', ') : '',
        }
      })
    }

    // ---- 样式 -------------------------------------------------------------

    var CSS = [
      '.stwd{display:flex;flex-direction:column;gap:16px;padding:6px 2px 24px;font-size:13px;color:var(--dsw-alias-label-primary,#1f2328);}',
      '.stwd-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;}',
      '.stwd-lead{color:var(--dsw-alias-label-secondary,#5b6270);line-height:1.75;max-width:62ch;}',
      '.stwd-chip{flex:none;display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;border:1px solid var(--dsw-alias-border-l1,#e3e6eb);background:var(--dsw-alias-bg-layer-2,#f6f7f9);color:var(--dsw-alias-label-secondary,#5b6270);}',
      '.stwd-chip.on{color:var(--dsw-alias-state-success-primary,#1a7f37);border-color:var(--dsw-alias-state-success-primary,#1a7f37);}',
      '.stwd-dot{width:6px;height:6px;border-radius:50%;background:currentColor;}',
      '.stwd-help{border:1px solid var(--dsw-alias-border-l1,#e3e6eb);border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f8f9fb);padding:12px 14px;line-height:1.85;color:var(--dsw-alias-label-secondary,#5b6270);}',
      '.stwd-help b{color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;}',
      '.stwd-help code{font-family:ui-monospace,Consolas,monospace;font-size:12px;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e3e6eb);border-radius:4px;padding:0 4px;}',
      '.stwd-card{border:1px solid var(--dsw-alias-border-l1,#e3e6eb);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden;}',
      '.stwd-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:var(--dsw-alias-bg-layer-2,#f6f7f9);border-bottom:1px solid var(--dsw-alias-border-l1,#e3e6eb);}',
      '.stwd-head-t{font-weight:600;}',
      '.stwd-count{color:var(--dsw-alias-label-tertiary,#8a909c);font-size:12px;font-weight:400;margin-left:8px;}',
      '.stwd-cols{display:grid;grid-template-columns:minmax(170px,1fr) minmax(240px,1.5fr) 56px;gap:10px;padding:8px 14px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a909c);border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3);}',
      '.stwd-row{display:grid;grid-template-columns:minmax(170px,1fr) minmax(240px,1.5fr) 56px;gap:10px;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3);align-items:start;}',
      '.stwd-row:last-of-type{border-bottom:0;}',
      '.stwd-field{display:flex;flex-direction:column;gap:5px;min-width:0;}',
      '.stwd-input{width:100%;box-sizing:border-box;padding:6px 9px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#d0d4da);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;font-family:ui-monospace,Consolas,monospace;}',
      '.stwd-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary,#2f6feb);}',
      '.stwd-hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#8a909c);line-height:1.5;}',
      '.stwd-btn{padding:5px 11px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#d0d4da);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);cursor:pointer;font-size:12px;white-space:nowrap;}',
      '.stwd-btn:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);}',
      '.stwd-btn.primary{background:var(--dsw-alias-brand-primary,#2f6feb);border-color:var(--dsw-alias-brand-primary,#2f6feb);color:#fff;}',
      '.stwd-btn.primary:disabled{opacity:.5;cursor:default;}',
      '.stwd-btn.ghost{border-color:transparent;background:transparent;color:var(--dsw-alias-state-error-primary,#c9302c);}',
      '.stwd-btn.ghost:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);}',
      '.stwd-btn.subtle{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary,#5b6270);}',
      '.stwd-btn.subtle:hover{background:var(--dsw-alias-bg-layer-2,#eef1f5);color:var(--dsw-alias-label-primary,#1f2328);}',
      '.stwd-btn[disabled]{opacity:.55;cursor:default;}',
      '.stwd-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 14px;background:var(--dsw-alias-bg-layer-2,#f6f7f9);border-top:1px solid var(--dsw-alias-border-l1,#eef0f3);}',
      '.stwd-checks{display:flex;align-items:center;gap:14px;flex-wrap:wrap;}',
      '.stwd-check{display:flex;align-items:center;gap:6px;}',
      '.stwd-chips{display:flex;flex-wrap:wrap;gap:6px;}',
      '.stwd-tag{padding:2px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,#d0d4da);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#5b6270);cursor:pointer;font-size:11.5px;line-height:1.8;user-select:none;}',
      '.stwd-tag:hover{border-color:var(--dsw-alias-brand-primary,#2f6feb);}',
      '.stwd-tag.on{background:var(--dsw-alias-brand-primary,#2f6feb);border-color:var(--dsw-alias-brand-primary,#2f6feb);color:#fff;}',
      '.stwd-input::-webkit-calendar-picker-indicator{display:none;}',
      '.stwd-group{display:grid;grid-template-columns:minmax(120px,.6fr) minmax(220px,1.4fr) 56px;gap:10px;padding:9px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,#eef0f3);align-items:center;}',
      '.stwd-group:last-of-type{border-bottom:0;}',
      '.stwd-test{display:grid;grid-template-columns:1fr auto;gap:8px;padding:12px 14px;align-items:center;}',
      '.stwd-testout{grid-column:1 / -1;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary,#5b6270);}',
      '.stwd-testout b{color:var(--dsw-alias-label-primary,#1f2328);}',
      '.stwd-empty{padding:18px 14px;color:var(--dsw-alias-label-tertiary,#8a909c);line-height:1.7;}',
      '.stwd-msg{font-size:12px;line-height:1.6;}',
      '.stwd-msg.ok{color:var(--dsw-alias-state-success-primary,#1a7f37);}',
      '.stwd-msg.err{color:var(--dsw-alias-state-error-primary,#c9302c);}',
      '.stwd-meta{font-size:11px;color:var(--dsw-alias-label-tertiary,#8a909c);line-height:1.7;word-break:break-all;}',
    ].join('')

    function ensureStyles() {
      if (document.getElementById('dsh-tool-steward-style') !== null) return
      var el = document.createElement('style')
      el.id = 'dsh-tool-steward-style'
      el.textContent = CSS
      document.head.appendChild(el)
    }

    // ---- 组件 -------------------------------------------------------------

    function StewardSection() {
      var dataState = React.useState(null)
      var data = dataState[0]
      var setData = dataState[1]
      var hitsState = React.useState({})
    var hits = hitsState[0]
    var setHits = hitsState[1]
    var groupsState = React.useState([])
      var groups = groupsState[0]
      var setGroups = groupsState[1]
      var rowsState = React.useState([])
      var rows = rowsState[0]
      var setRows = rowsState[1]
      // 一级（规则 + 组 + 开关）和二级（AI 自己能动的范围）各存各的：
      // 两套脏标记、两套状态、两个保存按钮。保存一段时，另一段没存的改动原地留着。
      var rulesFlagsState = React.useState({ enforce: true, verbose: false })
      var rulesFlags = rulesFlagsState[0]
      var setRulesFlags = rulesFlagsState[1]
      var selfFlagsState = React.useState({ enabled: true, scope: 'all', groups: [] })
      var selfFlags = selfFlagsState[0]
      var setSelfFlags = selfFlagsState[1]
      var statusState = React.useState({ kind: 'idle', text: '' })
      var status = statusState[0]
      var setStatus = statusState[1]
      var pBusyState = React.useState(false)
      var pBusy = pBusyState[0]
      var setPBusy = pBusyState[1]
      var sBusyState = React.useState(false)
      var sBusy = sBusyState[0]
      var setSBusy = sBusyState[1]
      var pDirtyState = React.useState(false)
      var pDirty = pDirtyState[0]
      var setPDirty = pDirtyState[1]
      var sDirtyState = React.useState(false)
      var sDirty = sDirtyState[0]
      var setSDirty = sDirtyState[1]
      var pNoteState = React.useState({ kind: 'idle', text: '' })
      var pNote = pNoteState[0]
      var setPNote = pNoteState[1]
      var sNoteState = React.useState({ kind: 'idle', text: '' })
      var sNote = sNoteState[0]
      var setSNote = sNoteState[1]
      var probeState = React.useState('')
      var probe = probeState[0]
      var setProbe = probeState[1]
      var toolsState = React.useState([])
      var tools = toolsState[0]
      var setTools = toolsState[1]
      var pickerState = React.useState(-1)
      var picker = pickerState[0]
      var setPicker = pickerState[1]
      var candState = React.useState([])
      var candidates = candState[0]
      var setCand = candState[1]
      var capsState = React.useState([])
      var caps = capsState[0]
      var setCaps = capsState[1]
      var capBusyState = React.useState(false)
      var capBusy = capBusyState[0]
      var setCapBusy = capBusyState[1]
      var seenState = React.useState([])
      var seen = seenState[0]
      var setSeen = seenState[1]
      var capAtState = React.useState('')
      var capAt = capAtState[0]
      var setCapAt = capAtState[1]
      var spaceState = React.useState([])
      var spaces = spaceState[0]
      var setSpaces = spaceState[1]
      var spaceBusyState = React.useState(false)
      var spaceBusy = spaceBusyState[0]
      var setSpaceBusy = spaceBusyState[1]
      var spaceNoteState = React.useState('')
      var spaceNote = spaceNoteState[0]
      var setSpaceNote = spaceNoteState[1]
      var spaceDoneState = React.useState('')
      var spaceDone = spaceDoneState[0]
      var setSpaceDone = spaceDoneState[1]

      function loadCaps() {
        setCapBusy(true)
        apiGet('/capabilities')
          .then(function (payload) {
            setCaps(Array.isArray(payload && payload.items) ? payload.items : [])
            setCapAt(new Date().toTimeString().slice(0, 8))
          })
          .catch(function () { setCaps([]) })
          .then(function () { setCapBusy(false) })
      }

      // 工作区列表单独拎出来：新增工作区后点一下就能重新读，不用整页刷新
      function loadSpaces(loud) {
        setSpaceBusy(true)
        setSpaceNote('刷新中…')
        return apiGet('/workspaces')
          .then(function (payload) {
            var items = Array.isArray(payload && payload.items) ? payload.items : []
            setSpaces(items)
            setSpaceNote('已刷新 ' + new Date().toTimeString().slice(0, 5) + ' · ' + items.length + ' 个')
            if (loud === true) {
              setStatus({ kind: 'ok', text: '工作区已重新读取：' + items.length + ' 个' })
              setSpaceDone('已刷新 · ' + items.length + ' 个')
              setTimeout(function () { setSpaceDone('') }, 2000)
            }
          })
          .catch(function (error) {
            setSpaceNote('读不到')
            setStatus({ kind: 'err', text: '工作区读取失败：' + (error && error.message ? error.message : '未知错误') })
          })
          .then(function () { setSpaceBusy(false) })
      }

      function loadTools() {
        return apiGet('/tools')
          .then(function (payload) {
            var items = Array.isArray(payload && payload.items) ? payload.items : []
            if (items.length > 0) setTools(items)
          })
          .catch(function () {})
      }

      /**
 * 接一份服务端状态。
 *
 * keep = 'primary'   → 保留本地还没存的一级改动（刚存完二级时）
 * keep = 'secondary' → 保留本地还没存的二级改动（刚存完一级时）
 * keep = undefined   → 首次读取，两边都按服务端来
 *
 * 这一步是分段保存里最容易出岔子的地方：存了二级就把一级没存的改动冲掉，
 * 用户会以为是自己点错了。所以"另一半"要么整体不动，一次也不 set。
 */
      function adopt(payload, keep) {
        var sv = (payload && payload.state && payload.state.selfService) || {}
        setData(payload)
        setHits(payload && payload.groupHits && typeof payload.groupHits === 'object' ? payload.groupHits : {})
        setTools(Array.isArray(payload && payload.tools) ? payload.tools : [])
        setSeen(Array.isArray(payload && payload.state && payload.state.seenWorkspaces) ? payload.state.seenWorkspaces : [])
        if (keep !== 'primary') {
          setGroups(groupsFrom(payload && payload.groups))
          setRows(rowsFrom(payload && payload.state ? payload.state.rules : []))
          setRulesFlags({
            enforce: payload && payload.state ? payload.state.enforce === true : true,
            verbose: payload && payload.state ? payload.state.verbose === true : false,
          })
          setPDirty(false)
        }
        if (keep !== 'secondary') {
          setSelfFlags({
            enabled: sv.enabled !== false,
            scope: sv.scope === 'groups' ? 'groups' : 'all',
            groups: Array.isArray(sv.groups) ? sv.groups.slice() : [],
          })
          setSDirty(false)
        }
      }

      React.useEffect(function () {
        var alive = true
        apiGet('/capabilities')
          .then(function (payload) {
            if (!alive) return
            setCaps(Array.isArray(payload && payload.items) ? payload.items : [])
            setCand(Array.isArray(payload && payload.candidates) ? payload.candidates : [])
          })
          .catch(function () {})
        loadSpaces()
        loadTools()
        apiGet('/state')
          .then(function (payload) { if (alive) adopt(payload) })
          .catch(function (error) { if (alive) setStatus({ kind: 'err', text: '读取失败：' + error.message }) })
        return function () { alive = false }
      }, [])

      // 在别处新建了工作区、再切回这一页时，自动重读一遍
      React.useEffect(function () {
        function onFocus() { loadSpaces() }
        window.addEventListener('focus', onFocus)
        return function () { window.removeEventListener('focus', onFocus) }
      }, [])

      function touch() {
        setPDirty(true)
        setPNote({ kind: 'idle', text: '' })
        setStatus({ kind: 'idle', text: '' })
      }

      function touchSelf() {
        setSDirty(true)
        setSNote({ kind: 'idle', text: '' })
      }

      function setRulesFlag(patch) {
        setRulesFlags(Object.assign({}, rulesFlags, patch))
        touch()
      }

      function setSelfFlag(patch) {
        setSelfFlags(Object.assign({}, selfFlags, patch))
        touchSelf()
      }

      function patchRow(index, key, value) {
        setRows(function (prev) {
          return prev.map(function (row, i) {
            if (i !== index) return row
            var next = { workspace: row.workspace, groups: row.groups.slice(), hideText: row.hideText }
            next[key] = value
            return next
          })
        })
        touch()
      }

      function toggleGroupOnRule(index, groupId) {
        setRows(function (prev) {
          return prev.map(function (row, i) {
            if (i !== index) return row
            var has = row.groups.indexOf(groupId) !== -1
            var nextGroups = has
              ? row.groups.filter(function (id) { return id !== groupId })
              : row.groups.concat([groupId])
            return { workspace: row.workspace, groups: nextGroups, hideText: row.hideText }
          })
        })
        touch()
      }

      function patchGroup(index, key, value) {
        setGroups(function (prev) {
          return prev.map(function (group, i) {
            if (i !== index) return group
            var next = { id: group.id, label: group.label, patternsText: group.patternsText }
            next[key] = value
            return next
          })
        })
        touch()
      }

      // 一级：规则 + 组 + 两个开关。组和规则是一起存的——删一个组会同时改到规则里勾着它的地方，
      // 分两次存就会出现"规则指着一个已经不存在的组"。
      function savePrimary() {
        setPBusy(true)
        setPNote({ kind: 'idle', text: '' })
        apiPost('/save', {
          enforce: rulesFlags.enforce,
          verbose: rulesFlags.verbose,
          groups: groups.map(function (group) {
            return { id: group.id, label: group.label, patterns: splitList(group.patternsText) }
          }),
          rules: rows.map(function (row) {
            return { workspace: row.workspace, groups: row.groups, hide: splitList(row.hideText) }
          }),
        })
          .then(function (payload) {
            adopt(payload, 'secondary')
            setPNote({ kind: 'ok', text: '已保存（一级 + 组）。之后新建的会话按新规则走，已经开着的会话不变。' })
          })
          .catch(function (error) { setPNote({ kind: 'err', text: '保存失败：' + error.message }) })
          .then(function () { setPBusy(false) })
      }

      // 二级：只发 selfService 这一段，一级的规则和组一个字节都不带。
      function saveSecondary() {
        setSBusy(true)
        setSNote({ kind: 'idle', text: '' })
        apiPost('/save', {
          selfService: { enabled: selfFlags.enabled, scope: selfFlags.scope, groups: selfFlags.groups },
        })
          .then(function (payload) {
            adopt(payload, 'primary')
            setSNote({ kind: 'ok', text: '已保存（二级）。只改了 AI 自己能动的范围，上面的规则没动。' })
          })
          .catch(function (error) { setSNote({ kind: 'err', text: '保存失败：' + error.message }) })
          .then(function () { setSBusy(false) })
      }

      var source = data && data.source ? data.source : null
    var recent = data && Array.isArray(data.recent) ? data.recent : []
      var deleteCount = 0
      rows.forEach(function (row) {
        var count = row.groups.length + splitList(row.hideText).length
        if (count > 0) deleteCount += 1
      })

      var groupRows = groups.map(function (group, index) {
        var tokens = splitList(group.patternsText)
        var pickerOpen = picker === index
        return h('div', { className: 'stwd-group', key: 'g' + (group.id || index), style: { alignItems: 'start' } },
          h('div', { className: 'stwd-field' },
            h('input', {
              className: 'stwd-input', value: group.label, placeholder: '组名，例如 长期记忆 / QQ 桥', spellCheck: false,
              onChange: function (event) { patchGroup(index, 'label', event.target.value) },
            }),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
              h('span', { className: 'stwd-hint' }, tokens.length > 0 ? tokens.length + ' 项' : '空组'),
              Object.prototype.hasOwnProperty.call(hits, group.id)
                ? h('span', { className: 'stwd-hint', style: hits[group.id] === 0 ? { color: '#c62c24' } : undefined },
                    hits[group.id] === 0
                      // 0 个不等于"写错了"：插件没装、或者还没把自己注册进来，都是 0
                      ? '现在一个都没匹配到（插件没装，或者还没加载）'
                      : '这台机器上匹配到 ' + hits[group.id] + ' 个工具')
                : null)),
          h('div', { className: 'stwd-field' },
            h('textarea', {
              className: 'stwd-input', value: group.patternsText, placeholder: 'qq_send, qq_wait, memory_search …',
              spellCheck: false, rows: 3,
              style: { resize: 'vertical', lineHeight: '1.6', fontFamily: 'ui-monospace,Consolas,monospace' },
              onChange: function (event) { patchGroup(index, 'patternsText', event.target.value) },
            }),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
              h('button', {
                className: 'stwd-btn', type: 'button',
                disabled: tools.length === 0,
                title: tools.length === 0 ? '工具清单还没读到，点上面的「刷新工作区」重读一遍' : '这台 DSH 上所有的工具都列在这儿，点一个就加进这个插件',
                onClick: function () { setPicker(pickerOpen ? -1 : index) },
              }, tools.length === 0
                ? '工具清单还没读到'
                : (pickerOpen ? '收起工具列表' : '从所有的工具里挑（' + tools.length + '）')),
              tools.length === 0
                ? h('span', { className: 'stwd-hint' }, '工具清单还没读到——点上面的「刷新工作区」，或开一个新会话。')
                : null),
            pickerOpen
              ? h('div', { className: 'stwd-chips', style: { marginTop: '4px' } },
                  tools.map(function (name) {
                    var on = tokens.indexOf(name) !== -1
                    return h('span', {
                      key: 't' + index + name,
                      className: 'stwd-tag' + (on ? ' on' : ''),
                      title: name,
                      onClick: function () {
                        var next = on
                          ? tokens.filter(function (token) { return token !== name })
                          : tokens.concat([name])
                        patchGroup(index, 'patternsText', next.join(', '))
                      },
                    }, name)
                  }))
              : null),
          h('button', {
            className: 'stwd-btn ghost', type: 'button',
            onClick: function () {
              var removedId = group.id
              setGroups(function (prev) { return prev.filter(function (_x, i) { return i !== index }) })
              setRows(function (prev) {
                return prev.map(function (row) {
                  return {
                    workspace: row.workspace,
                    groups: row.groups.filter(function (id) { return id !== removedId }),
                    hideText: row.hideText,
                  }
                })
              })
              setPicker(-1)
              touch()
            },
          }, '删除'))
      })

      // 可点的工作区：DSH 里真有的排前面（带标题），再补上「见过的」里没登记的。
      var wsPicks = (function () {
        var list = []
        var known = {}
        spaces.forEach(function (item) {
          if (!item || typeof item.path !== 'string' || item.path === '') return
          known[item.path] = true
          list.push({ path: item.path, label: item.title || item.path })
        })
        seen.forEach(function (item) {
          if (!item || typeof item.path !== 'string' || item.path === '' || known[item.path] === true) return
          known[item.path] = true
          list.push({ path: item.path, label: item.path })
        })
        return list
      })()

      var ruleRows = null
      if (data === null) {
        ruleRows = h('div', { className: 'stwd-empty' }, status.kind === 'err' ? status.text : '正在读取规则…')
      } else if (rows.length === 0) {
        ruleRows = h('div', { className: 'stwd-empty' }, '还没有规则。没有规则 = 什么都不拦，所有工作区都能看全部工具。')
      } else {
        ruleRows = rows.map(function (row, index) {
          var count = row.groups.length + splitList(row.hideText).length
          var hiddenSet = {}
          row.groups.forEach(function (id) {
            var found = null
            groups.forEach(function (group) { if (group.id === id) found = group })
            if (found === null) return
            splitList(found.patternsText).forEach(function (pattern) {
              tools.forEach(function (name) { if (matchPath(pattern, name)) hiddenSet[name] = true })
              if (tools.length === 0) hiddenSet[pattern] = true
            })
          })
          splitList(row.hideText).forEach(function (pattern) {
            tools.forEach(function (name) { if (matchPath(pattern, name)) hiddenSet[name] = true })
            if (tools.length === 0) hiddenSet[pattern] = true
          })
          var hiddenCount = Object.keys(hiddenSet).length
          return h('div', { className: 'stwd-row', key: 'r' + index },
            h('div', { className: 'stwd-field' },
              h('input', {
                className: 'stwd-input', value: row.workspace, placeholder: 'D:/path/to/workspace', spellCheck: false, list: 'stwd-ws-options',
                onChange: function (event) { patchRow(index, 'workspace', event.target.value) },
              }),
              h('span', { className: 'stwd-hint' }, '会话所在目录；** 表示"其余全部"'),
              wsPicks.length > 0
                ? h('div', { className: 'stwd-chips', style: { marginTop: '6px' } },
                    h('span', { className: 'stwd-hint' }, '点一下填上：'),
                    wsPicks.slice(0, 8).map(function (item) {
                      var short = item.label.length > 24 ? '…' + item.label.slice(-23) : item.label
                      return h('span', {
                        key: 'pick' + index + item.path,
                        className: 'stwd-tag' + (item.path === row.workspace ? ' on' : ''),
                        title: item.path,
                        onClick: function () { patchRow(index, 'workspace', item.path) },
                      }, short)
                    }),
                    wsPicks.length > 8
                      ? h('span', { className: 'stwd-hint' }, '还有 ' + (wsPicks.length - 8) + ' 个，在输入框里敲字可以筛')
                      : null)
                : h('div', { className: 'stwd-hint', style: { marginTop: '6px' } },
                    'DSH 里还没有工作区——在 DSH 里新建一个，再点上面的「刷新工作区」，这里就会出现可点的名字。')),
            h('div', { className: 'stwd-field' },
              h('div', { className: 'stwd-chips' },
                groups.length === 0
                  ? h('span', { className: 'stwd-hint' }, '还没有插件组，先去下面的「插件组」里建一个')
                  : groups.map(function (group) {
                      var on = row.groups.indexOf(group.id) !== -1
                      return h('span', {
                        key: 'rg' + group.id + index,
                        className: 'stwd-tag' + (on ? ' on' : ''),
                        onClick: function () { toggleGroupOnRule(index, group.id) },
                      }, group.label || '(未命名)')
                    })),
              h('input', {
                className: 'stwd-input', value: row.hideText, placeholder: '还想额外藏：foo_*, bar', spellCheck: false,
                onChange: function (event) { patchRow(index, 'hideText', event.target.value) },
              }),
              h('span', { className: 'stwd-hint' },
                count === 0
                  ? '没选组也没手写 → 这个工作区放行'
                  : '会隐藏 ' + hiddenCount + ' 个工具（' + row.groups.length + ' 个组 + ' + splitList(row.hideText).length + ' 项手写）')),
            h('div', null,
              h('button', {
                className: 'stwd-btn ghost', type: 'button',
                onClick: function () {
                  setRows(function (prev) { return prev.filter(function (_x, i) { return i !== index }) })
                  touch()
                },
              }, '删除')))
        })
      }

      var probeOut = null
      if (probe.trim() !== '') {
        var hitIndex = -1
        for (var i = 0; i < rows.length; i += 1) {
          if (matchPath(rows[i].workspace, probe)) { hitIndex = i; break }
        }
        if (hitIndex === -1 || rows.length === 0) {
          probeOut = h('div', { className: 'stwd-testout' }, '填上面的路径，这里会告诉你：在这个目录新开会话，会命中第几条规则、会藏掉哪些工具。没命中就是什么都不拦。')
        } else {
          var hitRow = rows[hitIndex]
          var names = hitRow.groups.map(function (id) {
            var found = null
            groups.forEach(function (group) { if (group.id === id) found = group })
            return found ? found.label : id
          }).concat(splitList(hitRow.hideText))
          probeOut = h('div', { className: 'stwd-testout' },
            '命中的是第 ', h('b', null, String(hitIndex + 1)), ' 条规则（工作区 ', h('b', null, hitRow.workspace || '(空)'), '）',
            names.length === 0 ? '，它不拦任何工具。' : '，会隐藏：' + names.join('、'))
        }
      }

      return h('div', { className: 'stwd' },
        h('div', { className: 'stwd-top' },
          h('div', { className: 'stwd-lead' },
            '按每个会话打开时的工作目录，决定哪些插件工具对它不可见。',
            h('br'),
            '规则从上往下匹配，先命中的生效。'),
          h('span', { className: 'stwd-chip' + (rulesFlags.enforce ? ' on' : '') },
            h('span', { className: 'stwd-dot' }), rulesFlags.enforce ? '正在拦截' : '只记日志')),

        h('div', { className: 'stwd-help' },
          h('div', null, h('b', null, '先按插件归组'), '：把同一个插件的工具名放进一个组，起个你能看懂的名字。'),
          h('div', null, h('b', null, '再写规则'), '：一个工作区，勾几个组，就是这个工作区看不到哪些插件。', h('code', null, '**'), ' 表示"其余全部"。'),
          h('div', null, h('b', null, '只做减法'), '：只写要藏什么。没勾组、也没手写 → 那个工作区完全放行。'),
          h('div', null, h('b', null, '两级'), '：这一页是「一级」，只有你能改，它定的是上限；工作区里那个 AI 自己能调的是「二级」，只能在上限之内做减法，越不过你。'),
          h('div', null, h('b', null, '两段各自存'), '：一级（规则 + 组 + 开关）和二级各有自己的保存按钮。存一段不会动另一段，另一边没存的改动会原地留着。'),
          h('div', null, h('b', null, '什么时候判'), '：会话**新建那一刻**判一次。改了规则只影响之后新开的会话，已经开着的会话不会变——这不是没生效，是它已经判过了。'),
          h('div', null, h('b', null, '要不要重启'), '：改规则不用重启；只有装或升级这个插件本身之后，才需要重启 DSH 让它加载。'),
          h('div', null, h('b', null, '工作区按路径匹配'), '：目录改名或搬家之后，旧规则就不再命中，那个工作区会变回「全部放行」。改名后记得回来把这条也改了。'),
          h('div', null, h('b', null, '一点提醒'), '：DSH 不告诉插件"这个工具是谁注册的"，所以组里的工具名还是要手填。填对了才拦得住。')),

        h('datalist', { id: 'stwd-ws-options' },
          wsPicks.map(function (item) { return h('option', { key: 'ws' + item.path, value: item.path }) })),

        h('div', { className: 'stwd-card' },
          h('div', { className: 'stwd-head' },
            h('div', { className: 'stwd-head-t' }, '一级 · 你定的上限',
              h('span', { className: 'stwd-count' },
                wsPicks.length + ' 个工作区可点 · ' + rows.length + ' 条规则 · ' + deleteCount + ' 条在拦'
                + (spaceNote === '' ? '' : ' · ' + spaceNote))),
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
              h('button', {
                className: 'stwd-btn subtle', type: 'button', title: '重新读一遍 DSH 里的工作区',
                disabled: spaceBusy,
                onClick: function () { loadSpaces(true); loadTools() },
              }, spaceBusy ? '刷新中…' : (spaceDone !== '' ? spaceDone : '刷新工作区')),
              h('button', {
                className: 'stwd-btn', type: 'button',
                onClick: function () { setRows(rows.concat([{ workspace: '**', groups: [], hideText: '' }])); touch() },
              }, '加一条规则'))),
          rows.length > 0
            ? h('div', { className: 'stwd-cols' }, h('span', null, '工作区'), h('span', null, '要隐藏的插件 / 工具'), h('span', null, ''))
            : null,
          ruleRows,
          h('div', { className: 'stwd-foot' },
            h('div', { className: 'stwd-checks' },
              h('label', { className: 'stwd-check' },
                h('input', {
                  type: 'checkbox', checked: rulesFlags.enforce,
                  onChange: function (event) { setRulesFlag({ enforce: event.target.checked }) },
                }),
                '真的拦（关掉只写日志）'),
              h('label', { className: 'stwd-check' },
                h('input', {
                  type: 'checkbox', checked: rulesFlags.verbose,
                  onChange: function (event) { setRulesFlag({ verbose: event.target.checked }) },
                }),
                '每次会话都记日志')),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
              pNote.kind !== 'idle'
                ? h('span', { className: 'stwd-msg ' + (pNote.kind === 'ok' ? 'ok' : 'err') }, pNote.text)
                : (pDirty ? h('span', { className: 'stwd-hint' }, '有未保存的改动（含下面的组）') : null),
              h('button', { className: 'stwd-btn primary', type: 'button', disabled: pBusy, onClick: savePrimary },
                pBusy ? '保存中…' : '保存一级')))),

        h('div', { className: 'stwd-card' },
          h('div', { className: 'stwd-head' },
            h('div', { className: 'stwd-head-t' }, '二级 · 工作区里的 AI 自己能调的范围',
              h('span', { className: 'stwd-count' }, selfFlags.enabled ? '开着' : '关着'))),
          h('div', { style: { padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px' } },
            h('label', { className: 'stwd-check' },
              h('input', {
                type: 'checkbox', checked: selfFlags.enabled,
                onChange: function (event) { setSelfFlag({ enabled: event.target.checked }) },
              }),
              '允许工作区里的 AI 在这个会话里收起 / 放回工具'),
            h('div', { className: 'stwd-hint' },
              '插件不用自己硬啃。可以偷个懒：让那个工作区里的 AI 帮你分——跟它说「把这些工具按插件归组，给出组名和匹配模式」，'
              + '然后照着下面「插件」那一段一格一格填。'),
            h('div', { className: 'stwd-checks' },
              h('label', { className: 'stwd-check' },
                h('input', {
                  type: 'radio', checked: selfFlags.scope === 'all',
                  onChange: function () { setSelfFlag({ scope: 'all' }) },
                }),
                '全部可见工具'),
              h('label', { className: 'stwd-check' },
                h('input', {
                  type: 'radio', checked: selfFlags.scope === 'groups',
                  onChange: function () { setSelfFlag({ scope: 'groups' }) },
                }),
                '只限下面勾选的组')),
            selfFlags.scope === 'groups'
              ? h('div', { className: 'stwd-chips' },
                  groups.length === 0
                    ? h('span', { className: 'stwd-hint' }, '还没有插件组，先去下面建')
                    : groups.map(function (group) {
                        var on = selfFlags.groups.indexOf(group.id) !== -1
                        return h('span', {
                          key: 'sg' + group.id,
                          className: 'stwd-tag' + (on ? ' on' : ''),
                          onClick: function () {
                            setSelfFlag({
                              groups: on
                                ? selfFlags.groups.filter(function (id) { return id !== group.id })
                                : selfFlags.groups.concat([group.id]),
                            })
                          },
                        }, group.label || '(未命名)')
                      }))
              : null,
            h('div', { className: 'stwd-hint' },
              '这一层只能做减法：被上面一级挡掉的工具，这里的 AI 放不回来；它收起的也只影响自己那个会话。')),
          h('div', { className: 'stwd-foot' },
            h('div', { className: 'stwd-checks' },
              h('span', { className: 'stwd-hint' }, '这一段是单独存的：存这里不会动上面的规则和组')),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
              sNote.kind !== 'idle'
                ? h('span', { className: 'stwd-msg ' + (sNote.kind === 'ok' ? 'ok' : 'err') }, sNote.text)
                : (sDirty ? h('span', { className: 'stwd-hint' }, '有未保存的改动') : null),
              h('button', { className: 'stwd-btn primary', type: 'button', disabled: sBusy, onClick: saveSecondary },
                sBusy ? '保存中…' : '保存二级')))),
        h('div', { className: 'stwd-card' },
          h('div', { className: 'stwd-head' },
            h('div', { className: 'stwd-head-t' }, '插件和功能组',
              h('span', { className: 'stwd-count' }, groups.length + ' 个'),
              // 组和一级规则是一起存的：这里改完得回上面点「保存一级」
              pDirty ? h('span', { className: 'stwd-count' }, '· 改过了，和一级一起保存') : null),
            (function () {
              var dead = groups.filter(function (group) {
                return Object.prototype.hasOwnProperty.call(hits, group.id) && hits[group.id] === 0
              })
              return h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                dead.length > 0
                  ? h('button', {
                      className: 'stwd-btn', type: 'button',
                      title: '这台机器上现在匹配不到工具的组，一次删掉（插件没装或还没加载都可能；删完要点「保存一级」）',
                      onClick: function () {
                        setGroups(groups.filter(function (group) {
                          return !Object.prototype.hasOwnProperty.call(hits, group.id) || hits[group.id] !== 0
                        }))
                        touch()
                      },
                    }, '删掉空组（' + dead.length + '）')
                  : null,
                h('button', {
                  className: 'stwd-btn', type: 'button',
                  onClick: function () {
                    setGroups(groups.concat([{ id: 'g' + Date.now().toString(36), label: '', patternsText: '' }]))
                    touch()
                  },
                }, '加一组'))
            })()),
          groups.length > 0
            ? h('div', { className: 'stwd-cols' }, h('span', null, '插件和功能组'), h('span', null, '这个组包含哪些工具'), h('span', null, ''))
            : null,
          groups.length === 0
            ? h('div', { className: 'stwd-empty' }, '还没有插件组。上面点「加一组」开始。')
            : groupRows,
          h('div', { className: 'stwd-foot' },
            h('div', { className: 'stwd-checks' },
              h('span', { className: 'stwd-hint' }, '组和规则一起存：删一个组会同时去掉规则里勾着它的地方，所以这里没有单独的保存')),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
              pDirty ? h('span', { className: 'stwd-hint' }, '有未保存的改动') : null,
              h('button', { className: 'stwd-btn primary', type: 'button', disabled: pBusy, onClick: savePrimary },
                pBusy ? '保存中…' : '保存一级')))),

        h('div', { className: 'stwd-card' },
          h('div', { className: 'stwd-head' },
            h('div', { className: 'stwd-head-t' }, '外部能力（不是插件）',
              h('span', { className: 'stwd-count' }, caps.filter(function (c) { return c.ok }).length + ' / ' + caps.length + ' 在线')),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
              capAt ? h('span', { className: 'stwd-hint' }, '刚刷新 ' + capAt) : null,
              h('button', { className: 'stwd-btn', type: 'button', disabled: capBusy, onClick: loadCaps }, capBusy ? '刷新中…' : '刷新'))),
          caps.length === 0
            ? h('div', { className: 'stwd-empty' }, '还没读到状态，点「刷新」试试。')
            : caps.map(function (cap) {
                return h('div', { key: 'cap' + cap.id, className: 'stwd-group', style: { gridTemplateColumns: '72px 1fr' } },
                  h('span', { className: 'stwd-tag' + (cap.ok ? ' on' : ''), style: { cursor: 'default', textAlign: 'center' } }, cap.ok ? '在线' : '离线'),
                  h('span', null,
                    h('div', { style: { fontWeight: 600 } }, cap.label),
                    h('div', { className: 'stwd-hint' }, cap.note || '')))
              }),
          candidates.length > 0
            ? h('div', { className: 'stwd-hint', style: { padding: '0 12px 10px' } },
                '候选里还活着、但没写进配置的：' + candidates.map(function (c) { return c.label + '（' + c.target + '）' }).join('、') + '。想常驻就把它写进 cordis.patch.yml 的 capabilities。')
            : null),        h('div', { className: 'stwd-card' },
          h('div', { className: 'stwd-head' },
            h('div', { className: 'stwd-head-t' }, '试算 · 这个目录会被怎么处理'),
            h('span', { className: 'stwd-hint' }, '不改任何东西，只算一遍')),
          h('div', { className: 'stwd-test' },
            h('input', {
              className: 'stwd-input', value: probe, spellCheck: false, list: 'stwd-ws-options',
              placeholder: '填一个工作区路径，看它会被哪条规则命中',
              onChange: function (event) { setProbe(event.target.value) },
            }),
            h('button', { className: 'stwd-btn', type: 'button', onClick: function () { setProbe('') } }, '清空')),
          probeOut),

        status.kind !== 'idle' ? h('div', { className: 'stwd-msg ' + (status.kind === 'ok' ? 'ok' : 'err') }, status.text) : null,

        data && data.loadError
          ? h('div', { className: 'stwd-msg err' },
              '规则文件读不出来：' + data.loadError + '。现在按“一条规则都没有”在跑——也就是什么都没藏。')
          : null,

        data && data.hasToolsApi === false
          ? h('div', { className: 'stwd-msg err' },
              '当前宿主没有提供 tools.view / tools.restrict，插件现在不起作用。先确认 DSH 版本（engines 要求 ≥0.2.2-rc.5）。')
          : null,

        recent.length > 0
          ? h('div', { className: 'stwd-card' },
              h('div', { className: 'stwd-head' },
                h('div', { className: 'stwd-head-t' }, '最近生效记录'),
                h('span', { className: 'stwd-hint' }, '每建一个会话记一条，最多 20 条')),
              h('div', { style: { padding: '4px 12px 12px' } },
                recent.slice().reverse().map(function (r, i) {
                  var bad = r.refused === 'ratio' || r.refused === 'no-tools-api'
                  var line = r.late === true
                    ? (r.cwd || '（没有工作区）') + ' · 晚到补上 ' + r.denied.length + ' 个：' + r.denied.join('、')
                    : (r.cwd || '（没有工作区）') + ' · 藏了 ' + r.denied.length + ' / ' + r.known + ' 个工具'
                  // 「还没加载」和「现在没有」是两件事，别混成一句"没找到"
                  if (r.missing && r.missing.length > 0) line += ' · 现在没有这些名字：' + r.missing.join('、')
                  if (r.pending && r.pending.length > 0) line += ' · 还没加载、出现就补上：' + r.pending.join('、')
                  if (!r.missing && !r.pending && r.unknown && r.unknown.length > 0) line += ' · 没找到：' + r.unknown.join('、')
                  if (r.refused === 'ratio') line += ' · 被护栏拒绝（超过上限比例），一个都没藏'
                  if (r.refused === 'no-tools-api') line += ' · 宿主没有 tools API'
                  return h('div', { key: i, className: 'stwd-hint', style: { padding: '4px 0', color: bad ? '#c62c24' : undefined } }, line)
                })))
          : null,

        h('div', { className: 'stwd-meta' },
          source
            ? '规则文件：' + source.file + (source.fromFile ? '（已保存过，正在用它）' : '（还没有文件，用默认值）')
            : '规则文件：读取中…',
          source ? h('br') : null,
          source ? '插件 ' + source.version + ' · 本次启动 ' + source.bootAt : null))
    }

    function apply(ctx) {
      ctx.effect(function () {
        ensureStyles()
        return function () {
          var el = document.getElementById('dsh-tool-steward-style')
          if (el !== null && el.parentNode !== null) el.parentNode.removeChild(el)
        }
      }, 'dsh-tool-steward: styles')

      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'steward',
          order: 48,
          locale: NS,
          label: function () { return '插件和功能管家' },
        }, function () {
          return h(StewardSection, null)
        })
      })
    }

    module.exports = {
      name: 'steward-ui',
      inject: ['slots'],
      apply: apply,
    }
    return module.exports
  },
})
