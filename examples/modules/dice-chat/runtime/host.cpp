// SPDX-License-Identifier: MIT
// Standalone DiceDriver ABI host (Windows and Linux). The Dice! core is a separate AGPL component.
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <dlfcn.h>
#include <iconv.h>
#include <unistd.h>
#include <cerrno>
#include <cstring>
#endif

#include <algorithm>
#include <chrono>
#include <climits>
#include <condition_variable>
#include <filesystem>
#include <iostream>
#include <mutex>
#include <set>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

#if defined(__has_include)
#if __has_include(<nlohmann/json.hpp>)
#include <nlohmann/json.hpp>
#else
#include "json.hpp"
#endif
#else
#include "json.hpp"
#endif

using json = nlohmann::json;
using ApiList = std::unordered_map<std::string, void*>;
#ifdef _WIN32
using LibraryHandle = HMODULE;
using EventStartup = void(__stdcall*)(void*, long long);
using EventEnable = void(__stdcall*)();
using EventGroup = int(__stdcall*)(int, long long, long long, const char*);
using EventPrivate = int(__stdcall*)(int, long long, const char*);
#else
using LibraryHandle = void*;
using EventStartup = void (*)(void*, long long);
using EventEnable = void (*)();
using EventGroup = int (*)(int, long long, long long, const char*);
using EventPrivate = int (*)(int, long long, const char*);
#endif

namespace {
// The login selects the existing Dice1 data directory. Use a separate local
// master for saves and FIFO markers: Dice! limits self-echo even for a master.
constexpr long long diceLogin = 1;
constexpr long long servant = 2;
std::string root;
std::string nickname = "Dice!";
std::mutex stateMutex;
std::condition_variable sent;
long long activeUser = 0;
long long activeTable = 0;
unsigned long long fences = 0;
std::string fenceTag;
json outputs = json::array();
ApiList apis;
bool coreUtf8 = false;

#ifdef _WIN32
// DiceDriver's Windows ABI uses the system ANSI code page. JSON on the
// connector interface always uses UTF-8.
std::string convert(const std::string& text, UINT from, UINT to) {
    if (text.empty()) return {};
    if (text.size() > INT_MAX) throw std::length_error("Text too long");
    const int bytes = static_cast<int>(text.size());
    const auto length = MultiByteToWideChar(from, MB_ERR_INVALID_CHARS, text.data(), bytes, nullptr, 0);
    if (!length) throw std::runtime_error("Invalid input for Dice! code page");
    std::wstring wide(length, L'\0');
    if (MultiByteToWideChar(from, MB_ERR_INVALID_CHARS, text.data(), bytes, wide.data(), length) != length)
        throw std::runtime_error("Dice! input decoding failed");
    const auto size = WideCharToMultiByte(to, 0, wide.data(), length, nullptr, 0, nullptr, nullptr);
    if (!size) throw std::runtime_error("Cannot size converted Dice! text");
    std::string result(size, '\0');
    if (WideCharToMultiByte(to, 0, wide.data(), length, result.data(), size, nullptr, nullptr) != size)
        throw std::runtime_error("Dice! output encoding failed");
    return result;
}
std::string toCore(const std::string& utf8) {
    return coreUtf8 ? utf8 : convert(utf8, CP_UTF8, CP_ACP);
}
std::string fromCore(const std::string& raw) {
    return coreUtf8 ? raw : convert(raw, CP_ACP, CP_UTF8);
}
void closeCore(LibraryHandle core) { FreeLibrary(core); }
[[noreturn]] void abortHost() { ExitProcess(1); }
#else
// Dice! v2.6.5 Linux cores process messages in GB18030 internally. JSON on the
// connector interface always uses UTF-8.
std::string iconvConvert(const std::string& text, const char* from, const char* to) {
    if (text.empty()) return {};
    iconv_t cd = iconv_open(to, from);
    if (cd == reinterpret_cast<iconv_t>(-1)) {
        throw std::runtime_error(std::string("iconv_open failed: ") + std::strerror(errno));
    }
    struct Guard {
        iconv_t handle;
        ~Guard() { iconv_close(handle); }
    } guard{cd};

    std::string input = text;
    char* inbuf = input.data();
    size_t inleft = input.size();
    std::string out(std::max<size_t>(input.size() * 4, 64), '\0');
    size_t outPos = 0;

    while (inleft > 0) {
        if (outPos == out.size()) out.resize(out.size() * 2);
        char* outbuf = out.data() + outPos;
        size_t outleft = out.size() - outPos;
        const size_t rc = iconv(cd, &inbuf, &inleft, &outbuf, &outleft);
        outPos = out.size() - outleft;
        if (rc == static_cast<size_t>(-1)) {
            if (errno == E2BIG) {
                out.resize(out.size() * 2);
                continue;
            }
            throw std::runtime_error(std::string("iconv conversion failed: ") + std::strerror(errno));
        }
    }
    while (true) {
        if (outPos == out.size()) out.resize(out.size() * 2);
        char* outbuf = out.data() + outPos;
        size_t outleft = out.size() - outPos;
        const size_t rc = iconv(cd, nullptr, nullptr, &outbuf, &outleft);
        outPos = out.size() - outleft;
        if (rc == static_cast<size_t>(-1)) {
            if (errno == E2BIG) {
                out.resize(out.size() * 2);
                continue;
            }
            throw std::runtime_error(std::string("iconv flush failed: ") + std::strerror(errno));
        }
        break;
    }
    out.resize(outPos);
    return out;
}
std::string toCore(const std::string& utf8) {
    return coreUtf8 ? utf8 : iconvConvert(utf8, "UTF-8", "GB18030");
}
std::string fromCore(const std::string& raw) {
    return coreUtf8 ? raw : iconvConvert(raw, "GB18030", "UTF-8");
}
void closeCore(LibraryHandle core) { dlclose(core); }
[[noreturn]] void abortHost() { _exit(1); }
#endif

const ApiList& getApis() { return apis; }
const std::string& getRoot() { return root; }
const char* driverVersion() { return "AgencyOS standalone DiceDriver 1"; }
const std::string& getNick(long long, long long uid) {
    static const std::string botName = "Dice!";
    if (uid == diceLogin || uid == servant) return botName;
    // The core copies this ABI reference after the callback returns. Do not hand
    // it the shared string whose lifetime extends beyond our lock.
    thread_local std::string snapshot;
    std::lock_guard<std::mutex> lock(stateMutex);
    snapshot = nickname;
    return snapshot;
}
const std::string& getGroupNick(long long, long long, long long uid) { return getNick(0, uid); }
const std::string& getGroupName(long long, long long) {
    static const std::string tableName = "AgencyOS";
    return tableName;
}
bool isFriend(long long, long long, bool) { return true; }
bool isMember(long long, long long, long long, bool) { return true; }
void debugLog(const std::string&) {}
void debugMsg(long long, const std::string&) {}
const std::set<long long>& emptyIds() {
    static const std::set<long long> ids;
    return ids;
}
const std::set<long long>& getIds(long long) { return emptyIds(); }
bool badEncoding = false;
void appendOutput(const char* visibility, const std::string& text) {
    try {
        outputs.push_back({{"visibility", visibility}, {"text", fromCore(text)}});
    } catch (const std::exception&) {
        // Never throw through the external core's worker callback.
        badEncoding = true;
    }
}
void sendPrivate(long long, long long uid, const std::string& text) {
    std::lock_guard<std::mutex> lock(stateMutex);
    if (uid == servant) {
        if (!fenceTag.empty() && text.find(fenceTag) != std::string::npos) {
            ++fences;
            sent.notify_all();
        }
        return;
    }
    if (activeUser && uid == activeUser && outputs.size() < 128)
        appendOutput("private", text);
}
void sendGroup(long long, long long gid, const std::string& text) {
    std::lock_guard<std::mutex> lock(stateMutex);
    if (activeTable && gid == activeTable && outputs.size() < 128)
        appendOutput("table", text);
}
// Send the marker verbatim to the reserved local identity. Dice! queues .send
// payloads directly; this does not depend on a roll template retaining its reason.
bool drain(EventPrivate whisper, const std::string& tag) {
    unsigned long long before;
    {
        std::lock_guard<std::mutex> lock(stateMutex);
        before = fences;
        fenceTag = tag;
    }
    const auto command = ".send me " + tag;
    whisper(0, servant, command.c_str());
    std::unique_lock<std::mutex> lock(stateMutex);
    return sent.wait_for(lock, std::chrono::seconds(3), [&] { return fences > before; });
}
template <class Function>
void add(const std::string& name, Function function) {
    apis[name] = reinterpret_cast<void*>(function);
}
template <class Function>
Function symbol(LibraryHandle library, const char* name) {
#ifdef _WIN32
    const auto address = GetProcAddress(library, name);
    if (!address) throw std::runtime_error(std::string("Missing Dice! export ") + name);
    return reinterpret_cast<Function>(address);
#else
    dlerror();
    const auto address = dlsym(library, name);
    const char* err = dlerror();
    if (!address || err) {
        throw std::runtime_error(
            std::string("Missing Dice! export ") + name + (err ? std::string(": ") + err : ""));
    }
    return reinterpret_cast<Function>(address);
#endif
}

int runHost(const std::filesystem::path& corePath, const std::filesystem::path& dataRoot, bool utf8) {
    coreUtf8 = utf8;
    root = std::filesystem::absolute(dataRoot).string();
    const auto absoluteCore = std::filesystem::absolute(corePath);
#ifdef _WIN32
    // Load a user-selected core only from its explicit path and normal Windows
    // system dependency directories. No QQ driver is loaded or registered.
    const LibraryHandle core = LoadLibraryExW(
        absoluteCore.c_str(),
        nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
    if (!core)
        throw std::runtime_error(
            "Cannot load Dice! core, Windows error " + std::to_string(GetLastError()));
#else
    const LibraryHandle core = dlopen(absoluteCore.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!core) {
        const char* err = dlerror();
        throw std::runtime_error(std::string("Cannot load Dice! core: ") + (err ? err : "unknown error"));
    }
#endif
    add("_DriverVer", driverVersion);
    add("GetRootDir", getRoot);
    add("DebugLog", debugLog);
    add("DebugMsg", debugMsg);
    add("GetNick", getNick);
    add("GetGroupNick", getGroupNick);
    add("GetGroupName", getGroupName);
    add("IsFriend", isFriend);
    add("IsGroupMember", isMember);
    add("GetGroupIDList", getIds);
    add("GetFriendQQList", getIds);
    add("SendPrivateMsg", sendPrivate);
    add("SendGroupMsg", sendGroup);
    const auto start = symbol<EventStartup>(core, "eventStartUp");
    const auto enable = symbol<EventEnable>(core, "eventEnable");
    const auto group = symbol<EventGroup>(core, "eventGroupMsg");
    const auto whisper = symbol<EventPrivate>(core, "eventPrivateMsg");
    const auto disable = symbol<EventEnable>(core, "eventDisable");
    start(reinterpret_cast<void*>(getApis), diceLogin);
    enable();
    if (!drain(whisper, "AGENCYOS-READY")) {
        std::cerr << "Dice! sender unavailable. Stop the runtime, back up the data directory, "
                     "set master: 2 in Dice1/conf/console.yaml and check .send before restarting."
                  << std::endl;
        disable();
        closeCore(core);
        return 2;
    }
    std::cout << "AGENCYOS " << json({{"ready", true}}).dump() << std::endl;
    std::string line;
    while (std::getline(std::cin, line)) {
        const auto request = json::parse(line);
        const auto& message = request.at("message");
        const auto uid = std::stoll(message.at("uid").get<std::string>());
        const auto gid = std::stoll(message.at("gid").get<std::string>());
        const bool direct = message.value("direct", false);
        if (uid <= servant || (direct ? gid != 0 : gid <= servant))
            throw std::runtime_error("Reserved virtual identity");
        {
            std::lock_guard<std::mutex> lock(stateMutex);
            activeUser = uid;
            activeTable = gid;
            nickname = toCore(message.at("nick").get<std::string>());
            outputs = json::array();
            badEncoding = false;
        }
        const auto command = toCore(message.at("fromMsg").get<std::string>());
        if (direct) whisper(0, uid, command.c_str());
        else group(0, gid, uid, command.c_str());
        // Persist Dice!'s own character state before returning a committed
        // result. This privileged command is generated by the host itself.
        whisper(0, servant, ".system save");
        // Dice!'s sender is FIFO. A private command from the reserved servant
        // appends a fence. Repeat until a complete fence interval has no reply,
        // including form-feed fragments requeued by the core's SendMsg loop.
        size_t previousSize = static_cast<size_t>(-1);
        bool drained = false;
        for (unsigned probes = 0; probes < 130; ++probes) {
            if (!drain(
                    whisper,
                    "AGENCYOS-FENCE-" + request.at("requestId").get<std::string>() + "-" +
                        std::to_string(probes)))
                break;
            std::lock_guard<std::mutex> lock(stateMutex);
            if (outputs.size() == previousSize) {
                drained = true;
                break;
            }
            previousSize = outputs.size();
        }
        json result;
        {
            std::lock_guard<std::mutex> lock(stateMutex);
            if (!drained || badEncoding) outputs = json::array();
            result = {
                {"code", drained && !badEncoding ? 0 : -1},
                {"protocol", "agencyos.dice/v1"},
                {"requestId", request.at("requestId")},
                {"outputs", outputs},
            };
            activeUser = activeTable = 0;
        }
        std::cout << "AGENCYOS " << result.dump() << std::endl;
        // Do not let late replies cross into a new request if the queue
        // cannot be drained. Shut down cleanly instead of forcing exit.
        if (!drained) {
            std::cerr << "Dice! queue lost synchronization. Check local .send settings." << std::endl;
            break;
        }
    }
    disable();
    // The core owns its worker lifetimes until eventDisable completes.
    closeCore(core);
    return 0;
}
}  // namespace

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
    try {
        if (argc < 3 || argc > 4)
            throw std::runtime_error("Usage: dice-host.exe CORE_DLL DATA_ROOT [ansi|utf8]");
        return runHost(argv[1], argv[2], argc == 4 && std::wstring(argv[3]) == L"utf8");
    } catch (const std::exception& error) {
        std::cerr << "Dice! host stopped: " << error.what() << std::endl;
        // A failed core may own partially initialized background workers. Terminate
        // the host after flushing diagnostics instead of running DLL unload hooks.
        abortHost();
    }
}
#else
int main(int argc, char** argv) {
    try {
        if (argc < 3 || argc > 4)
            throw std::runtime_error("Usage: dice-host CORE_SO DATA_ROOT [ansi|utf8]");
        return runHost(argv[1], argv[2], argc == 4 && std::string(argv[3]) == "utf8");
    } catch (const std::exception& error) {
        std::cerr << "Dice! host stopped: " << error.what() << std::endl;
        abortHost();
    }
}
#endif
