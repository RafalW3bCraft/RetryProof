"""Optional browser smoke test. Run npm run build first. Use --live to spend only Testnet XLM."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright, expect


def check_csv(page, width):
    """Exercise the browser with a saved RPC snapshot and no external requests."""
    snapshot = json.loads(Path('test/receipts.json').read_text())
    calls = []

    def rpc(route):
        request = route.request
        payload = request.post_data_json
        assert request.method == 'POST' and request.url == 'https://soroban-testnet.stellar.org/'
        calls.append(payload['method'])
        if payload['method'] == 'getNetwork':
            assert payload['params'] == {}
            result = {'passphrase': 'Test SDF Network ; September 2015'}
        else:
            assert payload['method'] == 'getLedgerEntries'
            assert list(payload['params']) == ['keys']
            keys = payload['params']['keys']
            assert len(keys) == 4
            result = {**snapshot, 'entries': [e for e in snapshot['entries'] if e['key'] in keys]}
        route.fulfill(json={'jsonrpc': '2.0', 'id': payload['id'], 'result': result})

    page.route('**/*', rpc)
    page.get_by_role('button', name='Check CSV').click()
    submit = page.get_by_role('button', name='Check receipts')
    payer = page.get_by_label('Public payer address')
    original_payer = payer.input_value()
    submit.click()
    status = page.get_by_role('status')
    expect(status).to_contain_text('1 matched · 1 conflict · 1 unresolved')
    page.get_by_label('Show only rows to review').check()
    expect(page.locator('.check-row')).to_have_count(2)
    expect(page.locator('.status-conflict summary')).to_contain_text('20 XLM')
    page.locator('.status-conflict summary').click()
    expect(page.locator('.status-conflict')).to_contain_text('Requested recipient')
    assert page.evaluate('document.documentElement.scrollWidth') <= width
    with page.expect_download() as report:
        page.get_by_role('button', name='Report JSON').click()
    data = json.loads(report.value.path().read_text())
    assert data['requestedXlm'] == '65' and data['matchedXlm'] == '10'
    assert [r['status'] for r in data['rows']] == ['matched', 'conflict', 'unresolved']
    page.get_by_role('button', name='Original batch').click()
    expect(status).to_have_count(0)
    original = page.get_by_label('CSV contents').input_value()
    page.locator('input[type=file]').set_input_files({
        'name': 'batch.csv', 'mimeType': 'text/csv', 'buffer': original.encode()
    })
    expect(payer).to_have_value('')
    expect(submit).to_be_disabled()
    payer.fill('S' + 'A'*55)
    submit.click()
    expect(page.get_by_role('alert')).to_contain_text('valid public Stellar')
    assert len(calls) == 2
    payer.fill(original_payer)
    submit.click()
    expect(status).to_contain_text('3 matched')
    expect(page.locator('.matched-total')).to_contain_text('60 XLM')
    assert calls == ['getNetwork', 'getLedgerEntries'] * 2
    page.unroute('**/*', rpc)
    page.route('**/*', lambda route: route.abort())
    submit.click()
    expect(page.get_by_role('alert')).to_contain_text('No result confirmed')
    expect(page.locator('.check-row')).to_have_count(0)
    expect(page.get_by_role('button', name='Report JSON')).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth') <= width
    print(width, 'CSV checks, upload, report and offline handling passed', flush=True)


live = '--live' in sys.argv
port = os.environ.get('PORT', '4173')
url = 'http://127.0.0.1:' + port + '/'
server = None
try:
    if live:
        server = subprocess.Popen(['node', 'src/server.ts'])
        for _ in range(50):
            if server.poll() is not None:
                raise RuntimeError('Local demo server failed to start')
            try:
                urllib.request.urlopen(url, timeout=2).close()
                break
            except OSError:
                time.sleep(0.2)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROME_BIN'))
        for width in ([1300] if live else [1300, 390, 320]):
            errors = []
            page = browser.new_page(viewport={'width':width, 'height':950})
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.goto(url if live else Path('dist/index.html').resolve().as_uri())
            expect(page.locator('h2')).to_have_text('Worker A stopped')
            expect(page.get_by_role('link', name='Watch narrated demo')).to_have_attribute(
                'href', 'https://rafalw3bcraft.github.io/RetryProof/watch.html')
            if live:
                page.get_by_role('button', name='Check saved evidence').click()
                expect(page.locator('.verify')).to_contain_text('checked offline', timeout=15000)
                page.get_by_role('button',name='Live run').click()
                expect(page.locator('.verify')).to_have_count(0)
                expect(page.get_by_role('button', name='Verify this run')).to_have_count(0)
                expect(page.locator('h2')).to_have_text('Prepare a payout batch')
            stages = ['Three jobs ready', 'Worker A stopped'] if live else []
            for title in stages + ['Batch recovered', 'No duplicate transfer', 'Changed terms rejected']:
                page.locator('button.primary').click()
                page.wait_for_function("""goal => document.querySelector('h2').textContent === goal ||
                     document.querySelector('[role=alert]') !== null""", arg=title, timeout=180000)
                if page.locator('[role=alert]').count():
                    raise AssertionError(page.locator('[role=alert]').inner_text())
                assert page.evaluate('document.documentElement.scrollWidth') <= width
                print(width, title, page.locator('.stats strong').all_inner_texts(), flush=True)
            expect(page.locator('.details')).to_contain_text('0 XLM moved')
            if live:
                page.get_by_role('button', name='Verify this run').click()
                page.locator('.verify, [role=alert]').first.wait_for(state='visible', timeout=240000)
                if page.locator('[role=alert]').count():
                    raise AssertionError(page.locator('[role=alert]').inner_text())
                expect(page.locator('.verify')).to_contain_text('Current run · Live receipts match · 4/4')
                print('Verified current run', flush=True)
            page.locator('.row').first.click()
            expect(page.locator('.details')).to_contain_text('#41')
            with page.expect_download() as download:
                page.get_by_role('button',name='Evidence JSON').click()
            assert download.value.suggested_filename == 'retryproof-run.json'
            page.locator('button.primary').click()
            expect(page.locator('h2')).to_have_text('Prepare a payout batch' if live else 'Three jobs ready')
            if not live:
                check_csv(page, width)
            assert not errors, errors
            page.close()
        browser.close()
finally:
    if server:
        server.terminate()
        server.wait()
