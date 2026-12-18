#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace std::chrono_literals;

static void check_target(HWND window, DWORD expected_pid, HWND initial_foreground) {
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    if (pid == 0 || pid != expected_pid || GetForegroundWindow() != initial_foreground) {
        throw std::runtime_error("Window owner or foreground changed");
    }
}

static void write_frame(
    const Direct3D11CaptureFrame& frame,
    const com_ptr<ID3D11Device>& device,
    const com_ptr<ID3D11DeviceContext>& context,
    const std::filesystem::path& file
) {
    const auto access = frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
    com_ptr<ID3D11Texture2D> source;
    check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D), source.put_void()));
    D3D11_TEXTURE2D_DESC desc{};
    source->GetDesc(&desc);
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    desc.MiscFlags = 0;
    com_ptr<ID3D11Texture2D> staging;
    check_hresult(device->CreateTexture2D(&desc, nullptr, staging.put()));
    context->CopyResource(staging.get(), source.get());

    const auto size = frame.ContentSize();
    if (size.Width < 1 || size.Height < 1 ||
        static_cast<UINT>(size.Width) > desc.Width || static_cast<UINT>(size.Height) > desc.Height) {
        throw std::runtime_error("Capture size changed");
    }
    const auto row_bytes = static_cast<DWORD>(size.Width * 4);
    BITMAPFILEHEADER file_header{};
    BITMAPINFOHEADER info{};
    file_header.bfType = 0x4D42;
    file_header.bfOffBits = sizeof(file_header) + sizeof(info);
    file_header.bfSize = file_header.bfOffBits + row_bytes * size.Height;
    info.biSize = sizeof(info);
    info.biWidth = size.Width;
    info.biHeight = -size.Height;
    info.biPlanes = 1;
    info.biBitCount = 32;
    info.biCompression = BI_RGB;
    std::ofstream out(file, std::ios::binary);
    if (!out) throw std::runtime_error("Cannot write capture");
    out.write(reinterpret_cast<const char*>(&file_header), sizeof(file_header));
    out.write(reinterpret_cast<const char*>(&info), sizeof(info));
    D3D11_MAPPED_SUBRESOURCE mapped{};
    check_hresult(context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
    const auto* bytes = static_cast<const char*>(mapped.pData);
    for (int row = 0; row < size.Height; ++row) {
        out.write(bytes + static_cast<size_t>(row) * mapped.RowPitch, row_bytes);
    }
    context->Unmap(staging.get(), 0);
    if (!out) throw std::runtime_error("Failed to write capture");
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 5) return 2;
    try {
        init_apartment();
        const auto window = reinterpret_cast<HWND>(std::stoull(argv[1]));
        const auto pid = static_cast<DWORD>(std::stoul(argv[2]));
        const auto guard = reinterpret_cast<HWND>(std::stoull(argv[3]));
        check_target(window, pid, guard);
        const auto interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
        GraphicsCaptureItem item{nullptr};
        check_hresult(interop->CreateForWindow(window, guid_of<GraphicsCaptureItem>(), put_abi(item)));

        com_ptr<ID3D11Device> d3d;
        com_ptr<ID3D11DeviceContext> context;
        check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, d3d.put(), nullptr, context.put()));
        const auto dxgi = d3d.as<IDXGIDevice>();
        com_ptr<::IInspectable> inspectable;
        check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(), inspectable.put()));
        const auto device = inspectable.as<Direct3D11::IDirect3DDevice>();
        const auto pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, item.Size());
        const auto session = pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled(false);
        session.StartCapture();
        const auto end = std::chrono::steady_clock::now() + 3s;
        while (std::chrono::steady_clock::now() < end) {
            check_target(window, pid, guard);
            const auto frame = pool.TryGetNextFrame();
            if (frame) {
                write_frame(frame, d3d, context, argv[4]);
                check_target(window, pid, guard);
                std::cout << "{\"frameQpc100ns\":" << frame.SystemRelativeTime().count() << "}\n";
                return 0;
            }
            std::this_thread::sleep_for(8ms);
        }
        throw std::runtime_error("No compositor frame received");
    } catch (const hresult_error& error) {
        std::wcerr << error.message().c_str() << L'\n';
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
    }
    return 1;
}
