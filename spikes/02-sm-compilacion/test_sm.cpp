#include "js/Initialization.h"
#include "jsapi.h"
#include "jsfriendapi.h"
#include "js/CompilationAndEvaluation.h"
#include "js/Conversions.h"
#include "js/Exception.h"
#include "js/SourceText.h"
#include "js/RealmOptions.h"
#include "js/GlobalObject.h"
#include "js/GCAPI.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>

static const JSClass global_class = { "global", JSCLASS_GLOBAL_FLAGS, &JS::DefaultGlobalClassOps };

int main() {
    printf("Step 1: JS_Init...\n");
    if (!JS_Init()) {
        printf("JS_Init failed\n");
        return 1;
    }
    printf("JS_Init OK\n");

    printf("Step 2: JS_NewContext(2MB)...\n");
    JSContext* cx = JS_NewContext(2 * 1024 * 1024);
    if (!cx) {
        printf("JS_NewContext failed - trying with 1MB...\n");
        cx = JS_NewContext(1 * 1024 * 1024);
    }
    if (!cx) {
        printf("JS_NewContext failed - trying with 512KB...\n");
        cx = JS_NewContext(512 * 1024);
    }
    if (!cx) {
        printf("JS_NewContext failed completely\n");
        return 1;
    }
    printf("JS_NewContext OK (maxbytes=%u)\n", JS_GetGCParameter(cx, JSGC_MAX_BYTES));

    printf("Step 3: Configuring GC...\n");
    JS_SetGCParameter(cx, JSGC_INCREMENTAL_GC_ENABLED, false);
    JS_SetGCParameter(cx, JSGC_COMPACTING_ENABLED, false);
    printf("GC configured\n");

    printf("Step 4: InitSelfHostedCode...\n");
    if (!JS::InitSelfHostedCode(cx)) {
        printf("InitSelfHostedCode failed\n");
        JS_DestroyContext(cx);
        return 1;
    }
    printf("InitSelfHostedCode OK\n");

    JS_SetContextPrivate(cx, NULL);

    printf("Step 5: Creating global...\n");
    JS::RealmCreationOptions creationOpt;
    creationOpt.setNewCompartmentAndZone();
    JS::RealmOptions opt(creationOpt, JS::RealmBehaviors{});

    JS::RootedObject global(cx, JS_NewGlobalObject(cx, &global_class, nullptr,
        JS::OnNewGlobalHookOption::FireOnNewGlobalHook, opt));
    if (!global) {
        printf("JS_NewGlobalObject failed\n");
        JS_DestroyContext(cx);
        return 1;
    }
    printf("JS_NewGlobalObject OK\n");

    {
        JSAutoRealm ar(cx, global);
        printf("Step 6: InitRealmStandardClasses...\n");
        if (!JS::InitRealmStandardClasses(cx)) {
            printf("InitRealmStandardClasses failed\n");
            JS_DestroyContext(cx);
            return 1;
        }
        printf("InitRealmStandardClasses OK\n");

        printf("Step 7: Evaluating '40+2'...\n");
        const char* code = "40 + 2";
        JS::SourceText<mozilla::Utf8Unit> srcBuf;
        if (!srcBuf.init(cx, code, strlen(code), JS::SourceOwnership::Borrowed)) {
            printf("SourceText init failed\n");
            JS_DestroyContext(cx);
            return 1;
        }

        JS::RootedValue rval(cx);
        if (!JS::Evaluate(cx, JS::CompileOptions(cx), srcBuf, &rval)) {
            printf("Evaluate failed: ");
            JS::RootedValue exc(cx);
            if (JS_GetPendingException(cx, &exc)) {
                JS_ClearPendingException(cx);
                JS::RootedString excStr(cx, JS::ToString(cx, exc));
                if (excStr) {
                    JS::UniqueChars bytes = JS_EncodeStringToUTF8(cx, excStr);
                    if (bytes) printf("%s", bytes.get());
                }
            }
            printf("\n");
            JS_DestroyContext(cx);
            return 1;
        }

        int32_t result;
        if (!JS::ToInt32(cx, rval, &result)) {
            printf("ToInt32 failed\n");
            JS_DestroyContext(cx);
            return 1;
        }
        printf("Result: %s = %d\n", code, result);
    }

    JS_DestroyContext(cx);
    JS_ShutDown();
    printf("SUCCESS: SpiderMonkey WASM is alive!\n");
    return 0;
}
