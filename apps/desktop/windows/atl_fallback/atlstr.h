// Stands in for the real <atlstr.h> when Visual Studio was installed without ATL.
//
// flutter_secure_storage_windows includes that header only for CA2W and CW2A, which turn
// text from one encoding into another. ATL is an optional part of Visual Studio, and the
// Build Tools leave it out, so the app could not be built there. ../CMakeLists.txt uses
// this file only when the real header is missing.
#ifndef RAIKO_ATL_FALLBACK_ATLSTR_H_
#define RAIKO_ATL_FALLBACK_ATLSTR_H_

#include <windows.h>

#include <vector>

class CA2W {
 public:
  explicit CA2W(const char* text) : buffer_(1, L'\0') {
    const int size = text ? MultiByteToWideChar(CP_THREAD_ACP, 0, text, -1, nullptr, 0) : 0;
    if (size > 0) {
      buffer_.resize(size);
      MultiByteToWideChar(CP_THREAD_ACP, 0, text, -1, buffer_.data(), size);
    }
    m_psz = buffer_.data();
  }
  CA2W(const CA2W&) = delete;
  CA2W& operator=(const CA2W&) = delete;

  operator wchar_t*() const { return m_psz; }

  wchar_t* m_psz;

 private:
  std::vector<wchar_t> buffer_;
};

class CW2A {
 public:
  explicit CW2A(const wchar_t* text) : buffer_(1, '\0') {
    const int size =
        text ? WideCharToMultiByte(CP_THREAD_ACP, 0, text, -1, nullptr, 0, nullptr, nullptr) : 0;
    if (size > 0) {
      buffer_.resize(size);
      WideCharToMultiByte(CP_THREAD_ACP, 0, text, -1, buffer_.data(), size, nullptr, nullptr);
    }
    m_psz = buffer_.data();
  }
  CW2A(const CW2A&) = delete;
  CW2A& operator=(const CW2A&) = delete;

  operator char*() const { return m_psz; }

  char* m_psz;

 private:
  std::vector<char> buffer_;
};

#endif  // RAIKO_ATL_FALLBACK_ATLSTR_H_
