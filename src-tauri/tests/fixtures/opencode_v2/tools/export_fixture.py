"""從 OpenCode 2.3.2 隔離環境匯出 V2 測試 fixture，並與 CLI 匯出逐筆比對。

用法：python -I export_fixture.py <root> <output.sql>
"""
import json
import pathlib
import sqlite3
import sys

TABLES = ['project', 'session_v2', 'session_message', 'session_part']
PLACEHOLDER = '__PROJECT_DIR__'


def sanitize(value, project):
    if not isinstance(value, str):
        return value
    for form in (project.replace('\\', '/'), project, project.replace('\\', '\\\\')):
        value = value.replace(form, PLACEHOLDER)
    return value


def literal(value):
    if value is None:
        return 'NULL'
    if isinstance(value, (int, float)):
        return repr(value)
    return "'" + value.replace("'", "''") + "'"


def compare_exports(con, root):
    for path in sorted((root / 'exports').glob('*.json')):
        exported = json.loads(path.read_text(encoding='utf-8-sig'))
        session_id = exported['info']['id']
        rows = con.execute(
            'select id, type, data from session_message where session_id = ? order by seq',
            [session_id]).fetchall()
        from_db = [dict(json.loads(data), id=mid, type=kind) for mid, kind, data in rows]
        tokens = con.execute(
            'select tokens_input, tokens_output, tokens_reasoning, time_archived from session_v2 where id = ?',
            [session_id]).fetchone()
        same = from_db == exported['messages']
        total_ok = (tokens[0], tokens[1], tokens[2]) == (
            exported['info']['tokens']['input'], exported['info']['tokens']['output'],
            exported['info']['tokens']['reasoning'])
        print(f'{session_id} messages_match={same} tokens_match={total_ok} '
              f'messages={len(from_db)} archived={tokens[3] is not None}')
        if not (same and total_ok):
            raise SystemExit('export mismatch')


def main():
    root = pathlib.Path(sys.argv[1])
    project = str(root / 'project')
    db = root / 'XDG_DATA_HOME' / 'opencode' / 'opencode.db'
    con = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
    compare_exports(con, root)
    lines = ['-- OpenCode 2.3.2 V2 fixture（由 export_fixture.py 產生，請勿手動修改）']
    for table in TABLES:
        (ddl,) = con.execute("select sql from sqlite_master where type='table' and name=?", [table]).fetchone()
        lines.append(ddl + ';')
        for (index_sql,) in con.execute(
                "select sql from sqlite_master where type='index' and tbl_name=? and sql is not null order by name",
                [table]):
            lines.append(index_sql + ';')
    for table in TABLES:
        cursor = con.execute(f'select * from "{table}"')
        columns = [item[0] for item in cursor.description]
        for row in cursor:
            values = ', '.join(literal(sanitize(value, project)) for value in row)
            lines.append(f'INSERT INTO "{table}" ({", ".join(columns)}) VALUES ({values});')
    output = '\n'.join(lines) + '\n'
    if project.replace('\\', '/') in output or 'Users' in output:
        raise SystemExit('fixture still contains local paths')
    pathlib.Path(sys.argv[2]).write_text(output, encoding='utf-8', newline='\n')
    print('written', sys.argv[2])


main()
