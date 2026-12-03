// Stubs for functions Emscripten does not provide
#include <sys/mman.h>

int madvise(void* addr, size_t length, int advice) {
    (void)addr;
    (void)length;
    (void)advice;
    return 0;
}
