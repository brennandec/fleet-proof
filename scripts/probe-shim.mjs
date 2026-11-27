// probe-shim — the one copy of the 15585909 guard shim (builder + rescue import it).
export const GUARD_COMMIT = '15585909';
// 15585909 guard, applied inside the probe copy only (macOS and GNU sed both take -i.bak)
// Where the old tests/conftest.py imports trustme (absent from the venv), the copy gets the same httpbin
// wrapper the miner carried (urljoin closure over pytest-httpbin's fixture).
const CONF_LINES = ['import pytest', 'from requests.compat import urljoin', '@pytest.fixture', 'def httpbin(httpbin):',
  '    u = httpbin.url.rstrip(chr(47)) + chr(47)', '    def inner(*suffix):', '        return urljoin(u, chr(47).join(suffix))', '    return inner'];
export const SHIM = "sed -i.bak -e 's/^from urllib3.exceptions import SNIMissingWarning$/SNIMissingWarning = None/' -e 's/^warnings.simplefilter.*$/pass/' tests/__init__.py"
  + " && { ! grep -q trustme tests/conftest.py || printf '%s\\n' " + CONF_LINES.map((l) => `'${l}'`).join(' ') + ' > tests/conftest.py; }';

