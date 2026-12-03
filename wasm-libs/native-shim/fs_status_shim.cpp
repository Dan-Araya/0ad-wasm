// LD_PRELOAD shim for the native pyrogenesis binary.
//
// `-replay -ooslog` crashes: the -replay code path never calls psSetLogDir,
// so the OOS log path is relative ("oos_logs") and CreateDirectoriesImpl
// (lib/file/file_system.cpp) recurses forever on the empty parent path ""
// until the stack overflows. The call chain reaches
// std::filesystem::status(path, error_code&) through the PLT into
// libstdc++.so, which makes it interposable: report the empty path as an
// existing directory and the recursion terminates. "oos_logs" is then
// created relative to the CWD.
//
// Build: g++ -shared -fPIC -std=c++17 -O2 fs_status_shim.cpp -o fs_status_shim.so -ldl
// Use:   LD_PRELOAD=./fs_status_shim.so ./pyrogenesis -replay=... -ooslog
#include <dlfcn.h>

#include <filesystem>
#include <system_error>

namespace std::filesystem
{
file_status status(const path& p, error_code& ec) noexcept
{
	using RealFn = file_status (*)(const path&, error_code&);
	static RealFn real = reinterpret_cast<RealFn>(
		dlsym(RTLD_NEXT, "_ZNSt10filesystem6statusERKNS_7__cxx114pathERSt10error_code"));

	if (p.empty())
	{
		ec.clear();
		return file_status(file_type::directory, perms::all);
	}
	return real(p, ec);
}
} // namespace std::filesystem
