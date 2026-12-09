# Apple SRP-6a test vector. Transcribes pysrp/srp/_pysrp.py (User.process_challenge,
# calculate_M, calculate_H_AMK, gen_x, H with rfc5054 padding) and
# pyicloud/srp_password.py (SrpPassword.encode). Only hashlib and pow.
import base64, hashlib, json, sys

N = int(''.join('''
AC6BDB41324A9A9BF166DE5E1389582FAF72B6651987EE07FC3192943DB56050A37329CBB4
A099ED8193E0757767A13DD52312AB4B03310DCD7F48A9DA04FD50E8083969EDB767B0CF60
95179A163AB3661A05FBD5FAAAE82918A9962F0B93B855F97993EC975EEAA80D740ADBF4FF
747359D041D5C33EA71D281E446B14773BCA97B43A23FB801676BD207A436C6481F1D2B907
8717461A5B9D32E688F87748544523B524B0D57D5EA77A2775D2ECFA032CFBDBF52FB37861
60279004E57AE6AF874E7303CE53299CCC041C7BC308D82A5698F3A8D0C38271AE35F8E9DB
FBB694B5C803D89F7AE435DE236D525F54759B65E372FCD68EF20FA7111F9E4AFF73'''.split()), 16)
g = 2
WIDTH = 256

def l2b(n):  # long_to_bytes: minimal big-endian, b'' for 0
    return n.to_bytes((n.bit_length() + 7) // 8, 'big')

def b2l(b):
    return int.from_bytes(b, 'big')

def H(*args, width=None):  # pysrp H with _rfc5054_compat = True
    h = hashlib.sha256()
    for s in args:
        data = l2b(s) if isinstance(s, int) else s
        if width is not None:
            h.update(bytes(width - len(data)))
        h.update(data)
    return h.digest()

def derive(password, salt, iterations, protocol):  # pyicloud SrpPassword.encode
    digest = hashlib.sha256(password.encode('utf-8')).digest()
    if protocol == 's2k_fo':
        digest = digest.hex().encode()
    return hashlib.pbkdf2_hmac('sha256', digest, salt, iterations, 32)

def HNxorg():
    hN = hashlib.sha256(l2b(N)).digest()
    hg = hashlib.sha256(bytes(WIDTH - len(l2b(g))) + l2b(g)).digest()
    return bytes(x ^ y for x, y in zip(hN, hg))

def vector(apple_id, password, salt, iterations, protocol, a, b):
    k = b2l(H(N, g, width=WIDTH))
    p = derive(password, salt, iterations, protocol)
    x = b2l(H(salt, H(b'' + b':' + p)))           # no_username_in_x
    v = pow(g, x, N)
    A = pow(g, a, N)
    B = (k * v + pow(g, b, N)) % N                   # server side (pysrp Verifier)
    u = b2l(H(A, B, width=WIDTH))
    S = pow((B - k * v), (a + u * x), N)
    S_server = pow(A * pow(v, u, N), b, N)
    assert S == S_server
    K = hashlib.sha256(l2b(S)).digest()
    M1 = hashlib.sha256(HNxorg() + hashlib.sha256(apple_id.encode()).digest() + salt + l2b(A) + l2b(B) + K).digest()
    M2 = hashlib.sha256(l2b(A) + M1 + K).digest()
    e = lambda bs: base64.b64encode(bs).decode()
    return {
        'appleId': apple_id, 'password': password, 'protocol': protocol, 'iterations': iterations,
        'salt': e(salt), 'a': l2b(a).hex(), 'b': l2b(b).hex(),
        'key': p.hex(), 'A': e(l2b(A)), 'B': e(l2b(B)), 'M1': e(M1), 'M2': e(M2),
    }

a = b2l(hashlib.sha256(b'client-a').digest() * 8) | (1 << (256 * 8 - 1))   # 256 bytes, top bit set like get_random_of_length
b = b2l(hashlib.sha256(b'server-b').digest() * 8)
salt = hashlib.sha256(b'salt').digest()[:16]
out = [vector('me@example.com', 'correct horse 비밀', salt, 1000, proto, a, b) for proto in ('s2k', 's2k_fo')]
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
