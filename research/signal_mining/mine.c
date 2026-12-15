/* Exhaustive 1..5 factor search, many outcome vectors at once, one result file per (slice, first factor).
 * mine slice.bin outdir [sample_units]. Units already written are skipped (resume). See run.py for the input layout.
 * Vector 0 is the one whose top rules are kept; other vectors only keep best scores, best rule and counts. */
#include <immintrin.h>
#include <math.h>
#include <omp.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define MAXF 256
#define K 5
#define TOP 200
#define VM 448
static int N, NF, V, FLOOR, W;
static int *fam, *gid, *season;
static float *vo, *vu, *ro, *ru, *EO, *EU;
static uint64_t *M;

typedef struct { float z, ex; int n, games; uint64_t hash; uint8_t f[K], side, size, list, kind; } Rec;
typedef struct {
    float bz[K][2][VM] __attribute__((aligned(64))), be[K][2][VM] __attribute__((aligned(64)));
    int cnt[K][3][VM] __attribute__((aligned(64)));
    uint8_t arg[K][2][VM][K + 1];
    long long rules[K];
    Rec heap[K][2][2][TOP]; int len[K][2][2]; float low[K][2][2];
    int stamp[4096], tick;
} Unit;
typedef struct { float so[VM], su[VM]; float wo, wu; } __attribute__((aligned(64))) Sums;

static void add_rows(const uint64_t *m, const uint64_t *minus, Sums *s, float sign) {
    int idx[40000], k = 0;
    for (int i = 0; i < W; i++)
        for (uint64_t x = minus ? m[i] & ~minus[i] : m[i]; x; x &= x - 1) idx[k++] = i * 64 + __builtin_ctzll(x);
    float wo = 0, wu = 0;
    for (int a = 0; a < k; a++) { wo += vo[idx[a]]; wu += vu[idx[a]]; }
    s->wo += sign * wo; s->wu += sign * wu;
    __m512 sg = _mm512_set1_ps(sign);
    for (int c = 0; c < V; c += 64) {
        __m512 a0, a1, a2, a3, b0, b1, b2, b3;
        a0 = a1 = a2 = a3 = b0 = b1 = b2 = b3 = _mm512_setzero_ps();
        for (int a = 0; a < k; a++) {
            const float *o = EO + (size_t)idx[a] * V + c, *u = EU + (size_t)idx[a] * V + c;
            a0 = _mm512_add_ps(a0, _mm512_load_ps(o)); a1 = _mm512_add_ps(a1, _mm512_load_ps(o + 16));
            a2 = _mm512_add_ps(a2, _mm512_load_ps(o + 32)); a3 = _mm512_add_ps(a3, _mm512_load_ps(o + 48));
            b0 = _mm512_add_ps(b0, _mm512_load_ps(u)); b1 = _mm512_add_ps(b1, _mm512_load_ps(u + 16));
            b2 = _mm512_add_ps(b2, _mm512_load_ps(u + 32)); b3 = _mm512_add_ps(b3, _mm512_load_ps(u + 48));
        }
#define ACC(dst, off, v) _mm512_store_ps(dst + c + off, _mm512_fmadd_ps(sg, v, _mm512_load_ps(dst + c + off)))
        ACC(s->so, 0, a0); ACC(s->so, 16, a1); ACC(s->so, 32, a2); ACC(s->so, 48, a3);
        ACC(s->su, 0, b0); ACC(s->su, 16, b1); ACC(s->su, 32, b2); ACC(s->su, 48, b3);
    }
}

static int games_of(const uint64_t *m, Unit *U, int *seasons, int *pos, int side) {
    int g = 0, sn[4] = {0}; float sp[4] = {0};
    const float *r = side ? ru : ro;
    U->tick++;
    for (int i = 0; i < W; i++)
        for (uint64_t x = m[i]; x; x &= x - 1) {
            int k = i * 64 + __builtin_ctzll(x), id = gid[k], s = season[k];
            sn[s]++; sp[s] += r[k];
            int *st = &U->stamp[id];
            if (*st != U->tick) { *st = U->tick; g++; }
        }
    *seasons = 0; *pos = 1;
    for (int s = 0; s < 4; s++) { *seasons += sn[s] > 0; if (sn[s] >= 15 && sp[s] <= 0) *pos = 0; }
    return g;
}
static int NSEAS;

static void push(Unit *U, int d, int list, int kind, const Rec *r) {
    Rec *h = U->heap[d][list][kind]; int *len = &U->len[d][list][kind], worst = 0;
    for (int i = 0; i < *len; i++) {
        if (h[i].hash == r->hash && h[i].side == r->side) return;
        if (h[i].z < h[worst].z) worst = i;
    }
    if (*len < TOP) h[(*len)++] = *r; else if (r->z > h[worst].z) h[worst] = *r; else return;
    if (*len == TOP) { float lo = 1e9f; for (int i = 0; i < TOP; i++) if (h[i].z < lo) lo = h[i].z; U->low[d][list][kind] = lo; }
}

static void score(Unit *U, const uint64_t *m, int n, int d, const Sums *s, const uint8_t *f, int redundant) {
    U->rules[d]++;
    int elig = -1;                              /* lazy: is this a main-list rule (60+ bets, 30+ games, 2+ seasons) */
    int seasons, pos, games = 0;
    for (int side = 0; side < 2; side++) {
        float w = side ? s->wu : s->wo;
        if (w <= 0) continue;
        const float *sum = side ? s->su : s->so;
        __m512 rs = _mm512_set1_ps(1.0f / sqrtf(w)), rn = _mm512_set1_ps(1.0f / n);
        for (int c = 0; c < V; c += 16) {
            __m512 x = _mm512_load_ps(sum + c), z = _mm512_mul_ps(x, rs), e = _mm512_mul_ps(x, rn);
            for (int t = 0; t < 3; t++) {
                __mmask16 k = _mm512_cmp_ps_mask(z, _mm512_set1_ps(3.0f + t), _CMP_GE_OQ);
                if (k) { __m512i *p = (__m512i *)&U->cnt[d][t][c]; *p = _mm512_mask_add_epi32(*p, k, *p, _mm512_set1_epi32(1)); }
            }
            __mmask16 g0 = _mm512_cmp_ps_mask(z, _mm512_load_ps(&U->bz[d][0][c]), _CMP_GT_OQ) |
                           _mm512_cmp_ps_mask(e, _mm512_load_ps(&U->be[d][0][c]), _CMP_GT_OQ);
            __mmask16 g1 = _mm512_cmp_ps_mask(z, _mm512_load_ps(&U->bz[d][1][c]), _CMP_GT_OQ) |
                           _mm512_cmp_ps_mask(e, _mm512_load_ps(&U->be[d][1][c]), _CMP_GT_OQ);
            if (!(n >= 60 ? g0 | g1 : g1)) continue;
            int list = 1;
            if (n >= 60) {
                if (elig < 0) { games = games_of(m, U, &seasons, &pos, side); elig = games >= 30 && seasons >= (NSEAS < 2 ? NSEAS : 2); }
                list = !elig;
            }
            float zz[16] __attribute__((aligned(64))), ee[16] __attribute__((aligned(64)));
            _mm512_store_ps(zz, z); _mm512_store_ps(ee, e);
            for (unsigned k = list ? g1 : g0; k; k &= k - 1) {
                int l = __builtin_ctz(k), v = c + l;
                if (ee[l] > U->be[d][list][v]) U->be[d][list][v] = ee[l];
                if (zz[l] > U->bz[d][list][v]) {
                    U->bz[d][list][v] = zz[l];
                    memcpy(U->arg[d][list][v], f, K); U->arg[d][list][v][K] = side;
                }
            }
        }
        float z0 = sum[0] / sqrtf(w);
        if (redundant || z0 < 2.0f) continue;
        int lo_list = n >= 60 ? 0 : 1;
        if (z0 <= U->low[d][lo_list][0] && z0 <= U->low[d][lo_list][1] && z0 <= U->low[d][1][0] && z0 <= U->low[d][1][1]) continue;
        games = games_of(m, U, &seasons, &pos, side);
        int list = !(n >= 60 && games >= 30 && seasons >= (NSEAS < 2 ? NSEAS : 2));
        uint64_t h = 1469598103934665603ULL;
        for (int i = 0; i < W; i++) h = (h ^ m[i]) * 1099511628211ULL, h ^= h >> 29;
        Rec r = {z0, sum[0] / n, n, games, h, {0}, (uint8_t)side, (uint8_t)(d + 1), (uint8_t)list, 0};
        memcpy(r.f, f, K);
        push(U, d, list, 0, &r);
        if (pos) { r.kind = 1; push(U, d, list, 1, &r); }
    }
}

static void dfs(Unit *U, int depth, const uint64_t *m, int n, const Sums *s, const int *ext, int next, uint64_t used,
                uint8_t *f, uint64_t *scratch, Sums *sc) {
    int keep[MAXF], cnt[MAXF], nk = 0;
    uint64_t *child = scratch + (size_t)depth * W;
    for (int e = 0; e < next; e++) {
        int j = ext[e], c = 0;
        if (used >> fam[j] & 1) continue;
        for (int i = 0; i < W; i++) c += __builtin_popcountll(m[i] & M[(size_t)j * W + i]);
        if (c >= FLOOR) { keep[nk] = j; cnt[nk++] = c; }
    }
    for (int e = 0; e < nk; e++) {
        int j = keep[e], c = cnt[e];
        for (int i = 0; i < W; i++) child[i] = m[i] & M[(size_t)j * W + i];
        Sums *cs = &sc[depth];
        if (c <= n - c) { memset(cs, 0, sizeof *cs); add_rows(child, NULL, cs, 1); }
        else { *cs = *s; if (c < n) add_rows(m, child, cs, -1); }
        f[depth] = j;
        score(U, child, c, depth, cs, f, c == n);
        if (depth + 1 < K) dfs(U, depth + 1, child, c, cs, keep + e + 1, nk - e - 1, used | 1ULL << fam[j], f, scratch, sc);
        f[depth] = 255;
    }
}

static void *rd(FILE *f, size_t bytes) {
    void *p = aligned_alloc(64, (bytes + 63) / 64 * 64);
    if (!p || fread(p, 1, bytes, f) != bytes) { fprintf(stderr, "short input\n"); exit(1); }
    return p;
}

int main(int argc, char **argv) {
    FILE *f = fopen(argv[1], "rb");
    int h[5];
    if (!f || fread(h, 4, 5, f) != 5) return 1;
    N = h[0]; NF = h[1]; V = h[2]; FLOOR = h[3]; NSEAS = h[4]; W = (N + 63) / 64;
    if (V > VM || V % 64 || N > 40000 || NF > MAXF) return 1;
    fam = rd(f, NF * 4); gid = rd(f, N * 4); season = rd(f, N * 4);
    vo = rd(f, N * 4); vu = rd(f, N * 4); ro = rd(f, N * 4); ru = rd(f, N * 4);
    M = rd(f, (size_t)NF * W * 8); EO = rd(f, (size_t)N * V * 4); EU = rd(f, (size_t)N * V * 4);
    fclose(f);
    int units = argc > 3 ? atoi(argv[3]) : NF, step = NF / units > 0 ? NF / units : 1;
#pragma omp parallel for schedule(dynamic, 1)
    for (int i = 0; i < NF; i += step) {
        char path[600], tmp[620];
        snprintf(path, sizeof path, "%s/%03d.unit", argv[2], i);
        if (access(path, F_OK) == 0) continue;
        Unit *U = aligned_alloc(64, (sizeof(Unit) + 63) / 64 * 64);
        memset(U, 0, sizeof(Unit));
        for (int d = 0; d < K; d++) for (int l = 0; l < 2; l++) {
            for (int v = 0; v < VM; v++) U->bz[d][l][v] = U->be[d][l][v] = -1e9f;
            U->low[d][l][0] = U->low[d][l][1] = 2.0f;
        }
        uint64_t *scratch = aligned_alloc(64, ((size_t)(K + 1) * W * 8 + 63) / 64 * 64), *m = M + (size_t)i * W;
        Sums *sc = aligned_alloc(64, sizeof(Sums) * (K + 1));
        int n = 0, ext[MAXF], ne = 0;
        for (int w = 0; w < W; w++) n += __builtin_popcountll(m[w]);
        if (n >= FLOOR) {
            uint8_t fs[K]; memset(fs, 255, K); fs[0] = i;
            memset(&sc[0], 0, sizeof(Sums)); add_rows(m, NULL, &sc[0], 1);
            score(U, m, n, 0, &sc[0], fs, 0);
            for (int j = i + 1; j < NF; j++) ext[ne++] = j;
            dfs(U, 1, m, n, &sc[0], ext, ne, 1ULL << fam[i], fs, scratch, sc);
        }
        snprintf(tmp, sizeof tmp, "%s.tmp", path);
        FILE *o = fopen(tmp, "wb");
        fwrite(U->rules, 8, K, o);
        for (int d = 0; d < K; d++) for (int l = 0; l < 2; l++) fwrite(U->bz[d][l], 4, V, o);
        for (int d = 0; d < K; d++) for (int l = 0; l < 2; l++) fwrite(U->be[d][l], 4, V, o);
        for (int d = 0; d < K; d++) for (int t = 0; t < 3; t++) fwrite(U->cnt[d][t], 4, V, o);
        for (int d = 0; d < K; d++) for (int l = 0; l < 2; l++) fwrite(U->arg[d][l], K + 1, V, o);
        for (int d = 0; d < K; d++) for (int l = 0; l < 2; l++) for (int q = 0; q < 2; q++)
            fwrite(U->heap[d][l][q], sizeof(Rec), U->len[d][l][q], o);
        fclose(o); rename(tmp, path);
        free(U); free(scratch); free(sc);
    }
    printf("%d\n", (int)sizeof(Rec));
    return 0;
}
