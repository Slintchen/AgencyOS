// SPDX-License-Identifier: MIT
// Standalone DiceDriver ABI host. The Dice! core is a separate AGPL component.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <filesystem>
#include <iostream>
#include <mutex>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>
#include "json.hpp"

using json = nlohmann::json;
using ApiList = std::unordered_map<std::string, void*>;
using EventStartup = void(__stdcall*)(void*, long long);
using EventEnable = void(__stdcall*)();
using EventGroup = int(__stdcall*)(int, long long, long long, const char*);
using EventPrivate = int(__stdcall*)(int, long long, const char*);

namespace {
constexpr long long servant = 1;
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
UINT coreEncoding = CP_ACP;

// DiceDriver's Windows ABI uses the system ANSI code page. JSON on the
// connector interface always uses UTF-8.
std::string convert(const std::string& text, UINT from, UINT to) {
    if (text.empty()) return {};
    const auto length = MultiByteToWideChar(from, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
    std::wstring wide(length, L'\0');
    MultiByteToWideChar(from, 0, text.data(), static_cast<int>(text.size()), wide.data(), length);
    const auto size = WideCharToMultiByte(to, 0, wide.data(), length, nullptr, 0, nullptr, nullptr);
    std::string result(size, '\0');
    WideCharToMultiByte(to, 0, wide.data(), length, result.data(), size, nullptr, nullptr);
    return result;
}

const ApiList& getApis() { return apis; }
const std::string& getRoot() { return root; }
const char* driverVersion() { return "AgencyOS standalone DiceDriver 1"; }
const std::string& getNick(long long, long long uid) {
    static const std::string botName = "Dice!";
    return uid == servant ? botName : nickname;
}
const std::string& getGroupNick(long long, long long, long long) { return nickname; }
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
void sendPrivate(long long, long long uid, const std::string& text) {
    std::lock_guard<std::mutex> lock(stateMutex);
    if (uid == servant) {
        if (!fenceTag.empty() && text.find(fenceTag) != std::string::npos) { ++fences; sent.notify_all(); }
        return;
    }
    if (activeUser && uid == activeUser && outputs.size() < 128)
        outputs.push_back({ {"visibility", "private"}, {"text", convert(text, coreEncoding, CP_UTF8)} });
}
void sendGroup(long long, long long gid, const std::string& text) {
    std::lock_guard<std::mutex> lock(stateMutex);
    if (activeTable && gid == activeTable && outputs.size() < 128)
        outputs.push_back({ {"visibility", "table"}, {"text", convert(text, coreEncoding, CP_UTF8)} });
}
template<class Function> void add(const std::string& name, Function function) {
    apis[name] = reinterpret_cast<void*>(function);
}
template<class Function> Function symbol(HMODULE library, const char* name) {
    const auto address = GetProcAddress(library, name);
    if (!address) throw std::runtime_error(std::string("Missing Dice! export ") + name);
    return reinterpret_cast<Function>(address);
}
}

int wmain(int argc, wchar_t** argv) {
    try {
        if (argc < 3 || argc > 4) throw std::runtime_error("Usage: dice-host.exe CORE_DLL DATA_ROOT [ansi|utf8]");
        if (argc == 4 && std::wstring(argv[3]) == L"utf8") coreEncoding = CP_UTF8;
        root = std::filesystem::absolute(argv[2]).string();
        // Load a user-selected core only from its explicit path and normal Windows
        // system dependency directories. No QQ driver is loaded or registered.
        const auto corePath = std::filesystem::absolute(argv[1]);
        const auto core = LoadLibraryExW(corePath.c_str(), nullptr,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
        if (!core) throw std::runtime_error("Cannot load Dice! core, Windows error " + std::to_string(GetLastError()));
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
        start(reinterpret_cast<void*>(getApis), servant);
        enable();
        std::cout << "AGENCYOS " << json({ {"ready", true} }).dump() << std::endl;
        std::string line;
        while (std::getline(std::cin, line)) {
            const auto request = json::parse(line);
            const auto& message = request.at("message");
            const auto uid = std::stoll(message.at("uid").get<std::string>());
            const auto gid = std::stoll(message.at("gid").get<std::string>());
            if (uid <= servant || gid <= servant) throw std::runtime_error("Reserved virtual identity");
            {
                std::lock_guard<std::mutex> lock(stateMutex);
                activeUser = uid;
                activeTable = gid;
                nickname = convert(message.at("nick").get<std::string>(), CP_UTF8, coreEncoding);
                outputs = json::array();
            }
            const auto command = convert(message.at("fromMsg").get<std::string>(), CP_UTF8, coreEncoding);
            group(0, gid, uid, command.c_str());
            // Persist Dice!'s own character state before returning a committed
            // result. This privileged command is generated by the host itself.
            whisper(0, servant, ".system save");
            // Dice!'s sender is FIFO. A private command from the reserved servant
            // appends a fence. Repeat until a complete fence interval has no reply,
            // including form-feed fragments requeued by the core's SendMsg loop.
            size_t previousSize = static_cast<size_t>(-1);
            for (unsigned probes = 0; probes < 130; ++probes) {
                unsigned long long before;
                {
                    std::lock_guard<std::mutex> lock(stateMutex);
                    before = fences;
                    fenceTag = "AGENCYOS-FENCE-" + request.at("requestId").get<std::string>() + "-" + std::to_string(probes);
                }
                const auto fenceCommand = ".r 1d1 " + fenceTag;
                whisper(0, servant, fenceCommand.c_str());
                std::unique_lock<std::mutex> lock(stateMutex);
                if (!sent.wait_for(lock, std::chrono::seconds(15), [&] { return fences > before; }))
                    throw std::runtime_error("Dice! sender fence timed out");
                if (outputs.size() == previousSize) break;
                previousSize = outputs.size();
                if (probes == 129) throw std::runtime_error("Dice! output limit reached");
            }
            json result;
            {
                std::lock_guard<std::mutex> lock(stateMutex);
                result = { {"code", 0}, {"protocol", "agencyos.dice/v1"},
                    {"requestId", request.at("requestId")}, {"outputs", outputs} };
                activeUser = activeTable = 0;
            }
            std::cout << "AGENCYOS " << result.dump() << std::endl;
        }
        disable();
        // The core owns its worker lifetimes until eventDisable completes.
        FreeLibrary(core);
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "Dice! host stopped: " << error.what() << std::endl;
        // A failed core may own partially initialized background workers. Terminate
        // the host after flushing diagnostics instead of running DLL unload hooks.
        ExitProcess(1);
    }
}
