/* Exhaustive 1..K factor search over bit masks, at most one factor per family.
 * A rule with fewer than `floor` props cannot gain props by adding conditions, so its supersets are skipped:
 * that pruning is exact, nothing at or above the floor is missed.
 *   gcc -O3 -march=native -fopenmp search.c -o search
 *   search slice.bin [maxk=5] [sample=1.0]     sample < 1 runs a random share of the first-two-factor branches (timing)
 * slice.bin: int32 n, nfac, nvec, floor; int32 family[nfac]; uint64 mask[nfac][W]; float over[nvec][W*64], under[nvec][W*64]
 * best_on_this_input is only for checking the engine against a brute force; timing.py feeds it made-up outcomes.
 * W = ceil(n/64) rounded up to a multiple of 8. over/under = profit in units of a 1-unit bet on that side for each row.
 */
#include <immintrin.h>
#include <omp.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAXF 256
static int N, NF, NV, FLOOR, W, MAXK;
static int fam[MAXF];
static uint64_t *M;
static float *OV, *UN;

typedef struct { long long rules[8]; double best[8]; char pad[64]; } Stat;

static inline int andcount(const uint64_t *a, const uint64_t *b, uint64_t *out) {
    __m512i t = _mm512_setzero_si512();
    for (int i = 0; i < W; i += 8) {
        __m512i v = _mm512_and_si512(_mm512_load_si512((const void *)(a + i)), _mm512_load_si512((const void *)(b + i)));
        _mm512_store_si512((void *)(out + i), v);
        t = _mm512_add_epi64(t, _mm512_popcnt_epi64(v));
    }
    return (int)_mm512_reduce_add_epi64(t);
}

static void score(const uint64_t *m, int n, int depth, Stat *st) {
    for (int v = 0; v < NV; v++) {
        const float *o = OV + (size_t)v * W * 64, *u = UN + (size_t)v * W * 64;
        float so = 0, su = 0;
        if (n < N / 24) {                       /* sparse: walk the set bits */
            for (int i = 0; i < W; i++)
                for (uint64_t x = m[i]; x; x &= x - 1) {
                    int k = i * 64 + __builtin_ctzll(x);
                    so += o[k]; su += u[k];
                }
        } else {
            __m512 a = _mm512_setzero_ps(), b = _mm512_setzero_ps();
            for (int i = 0; i < W; i++) {
                uint64_t x = m[i];
                if (!x) continue;
                for (int q = 0; q < 4; q++) {
                    __mmask16 k = (__mmask16)(x >> (16 * q));
                    a = _mm512_mask_add_ps(a, k, a, _mm512_load_ps(o + i * 64 + 16 * q));
                    b = _mm512_mask_add_ps(b, k, b, _mm512_load_ps(u + i * 64 + 16 * q));
                }
            }
            so = _mm512_reduce_add_ps(a); su = _mm512_reduce_add_ps(b);
        }
        double r = (so > su ? so : su) / n;
        if (r > st->best[depth]) st->best[depth] = r;
    }
}

/* ext = factors that still had >= floor props with the parent; only those can work deeper */
static void dfs(int depth, const uint64_t *m, const int *ext, int next, uint64_t used, uint64_t *scratch, Stat *st) {
    int keep[MAXF], cnt[MAXF], nk = 0;
    uint64_t *child = scratch + (size_t)depth * W;
    for (int e = 0; e < next; e++) {
        int j = ext[e];
        if (used >> fam[j] & 1) continue;
        int n = andcount(m, M + (size_t)j * W, child);
        if (n >= FLOOR) { keep[nk] = j; cnt[nk++] = n; }
    }
    for (int e = 0; e < nk; e++) {
        int j = keep[e];
        andcount(m, M + (size_t)j * W, child);
        st->rules[depth + 1]++;
        score(child, cnt[e], depth + 1, st);
        if (depth + 1 < MAXK)
            dfs(depth + 1, child, keep + e + 1, nk - e - 1, used | 1ULL << fam[j], scratch, st);
    }
}

int main(int argc, char **argv) {
    FILE *f = fopen(argv[1], "rb");
    MAXK = argc > 2 ? atoi(argv[2]) : 5;
    double sample = argc > 3 ? atof(argv[3]) : 1.0;
    int h[4];
    if (!f || fread(h, 4, 4, f) != 4) return 1;
    N = h[0]; NF = h[1]; NV = h[2]; FLOOR = h[3]; W = ((N + 63) / 64 + 7) / 8 * 8;
    if (NF > MAXF || fread(fam, 4, NF, f) != (size_t)NF) return 1;
    M = aligned_alloc(64, (size_t)NF * W * 8);
    OV = aligned_alloc(64, (size_t)NV * W * 256);
    UN = aligned_alloc(64, (size_t)NV * W * 256);
    if (fread(M, 8, (size_t)NF * W, f) != (size_t)NF * W) return 1;
    if (fread(OV, 4, (size_t)NV * W * 64, f) != (size_t)NV * W * 64) return 1;
    if (fread(UN, 4, (size_t)NV * W * 64, f) != (size_t)NV * W * 64) return 1;
    fclose(f);

    int T = omp_get_max_threads();
    Stat *S = calloc(T, sizeof(Stat));
    double t0 = omp_get_wtime();
    int npair = NF * NF, *pairs = malloc(sizeof(int) * npair), np = 0;
    srand(7);
    for (int i = 0; i < NF; i++)
        for (int j = i + 1; j < NF; j++)
            if (fam[i] != fam[j] && (sample >= 1 || rand() < sample * RAND_MAX)) pairs[np++] = i * NF + j;
#pragma omp parallel
    {
        Stat *st = &S[omp_get_thread_num()];
        uint64_t *scratch = aligned_alloc(64, (size_t)(MAXK + 2) * W * 8), *m2 = aligned_alloc(64, (size_t)W * 8);
        int ext[MAXF];
#pragma omp for schedule(dynamic, 1)
        for (int p = 0; p < np; p++) {
            int i = pairs[p] / NF, j = pairs[p] % NF;
            int n = andcount(M + (size_t)i * W, M + (size_t)j * W, m2);
            if (n < FLOOR) continue;
            st->rules[2]++;
            score(m2, n, 2, st);
            int ne = 0;
            for (int k = j + 1; k < NF; k++) ext[ne++] = k;
            if (MAXK > 2) dfs(2, m2, ext, ne, 1ULL << fam[i] | 1ULL << fam[j], scratch, st);
        }
    }
    long long total = 0, r[8] = {0};
    for (int t = 0; t < T; t++)
        for (int d = 2; d <= MAXK; d++) { r[d] += S[t].rules[d]; total += S[t].rules[d]; }
    double sec = omp_get_wtime() - t0, best[8] = {0};
    for (int t = 0; t < T; t++)
        for (int d = 2; d <= MAXK; d++) if (S[t].best[d] > best[d]) best[d] = S[t].best[d];
    printf("{\"seconds\":%.3f,\"rules_scored\":%lld,\"by_size\":[%lld,%lld,%lld,%lld],\"pairs_run\":%d,\"threads\":%d,\"best_on_this_input\":[%.6f,%.6f]}\n",
           sec, total, r[2], r[3], r[4], r[5], np, T, best[2], best[3]);
    return 0;
}
