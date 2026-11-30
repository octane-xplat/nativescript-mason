#include "pch.h"
#include "View.h"
#include "View.g.cpp"
#include <winrt/NativeScript.Mason.h>
#include "PanelCore.h"
#include "VisualApply.h"
#include "BufferUtil.h"
#include "Events.h"
#include <charconv>
#include <string_view>
#include <winrt/Microsoft.UI.Xaml.Automation.h>
#include <winrt/Microsoft.UI.Xaml.Input.h>
#include <winrt/Microsoft.UI.Xaml.Automation.Peers.h>

using namespace winrt;
using namespace winrt::Windows::Foundation;

namespace
{
    namespace nsm = winrt::NativeScript::Mason;

    nsm::Node CreateNodeForKind(nsm::Mason const& engine, int32_t kind)
    {
        switch (kind)
        {
        case 1: return engine.CreateTextNode(false);
        case 2: return engine.CreateImageNode();
        case 3: return engine.CreateButtonNode();
        case 4: return engine.CreateListItemNode();
        default: return engine.CreateNode(false);
        }
    }
}

namespace winrt::NativeScript::Mason::implementation
{
    View::View(int32_t nodeKind)
    {
        m_engine = nsm::Mason::Instance();
        m_nodeKind = nodeKind;
        m_node = CreateNodeForKind(m_engine, nodeKind);

        auto node = m_node;
        Loaded([node](winrt::Windows::Foundation::IInspectable const& sender, winrt::Microsoft::UI::Xaml::RoutedEventArgs const&)
        {
            if (node) node.MarkDirty();
            if (auto el = sender.try_as<winrt::Microsoft::UI::Xaml::UIElement>())
            {
                el.InvalidateMeasure();
                el.InvalidateArrange();
            }
        });
    }

    void View::Invalidate()
    {
        InvalidateMeasure();
        InvalidateArrange();
    }

    bool View::SetSmoothCorners(hstring const& values)
    {
        mason_shape::SmoothCorners corners{};
        if (!values.empty())
        {
            const auto text = winrt::to_string(values);
            std::string_view remaining = text;
            for (size_t i = 0; i < corners.size(); ++i)
            {
                const auto comma = remaining.find(',');
                const auto field = remaining.substr(0, comma);
                if (field.empty() || (comma == std::string_view::npos) != (i == corners.size() - 1)) return false;
                const auto end = field.data() + field.size();
                const auto result = std::from_chars(field.data(), end, corners[i]);
                if (result.ec != std::errc{} || result.ptr != end) return false;
                if (comma != std::string_view::npos) remaining.remove_prefix(comma + 1);
            }
            if (!mason_smooth_corners_path(0, 0, corners.data(), corners.size(), nullptr, 0)) return false;
        }
        if (m_visual.smoothCorners != corners)
        {
            m_visual.smoothCorners = corners;
            m_visual.valid = false;
            InvalidateArrange();
        }
        return true;
    }

    void View::SyncStyle(int32_t d0, int32_t d1, int32_t d2, int32_t d3)
    {
        m_visual.styleDirty = true;
        mason_leaf::StyleSynced(get_strong().as<winrt::Microsoft::UI::Xaml::UIElement>(), m_node, mason_leaf::DirtyWords(d0, d1, d2, d3));
    }

    Size View::MeasureOverride(Size const& availableSize)
    {
        if (!m_node) return Size{ 0, 0 };
        return mason_panel::Measure(m_engine, m_node, get_strong().as<winrt::Microsoft::UI::Xaml::UIElement>(), Children(), availableSize);
    }

    Size View::ArrangeOverride(Size const& finalSize)
    {
        if (!m_node) return finalSize;
        auto result = mason_panel::Arrange(get_strong().as<winrt::Microsoft::UI::Xaml::UIElement>(), m_node, Children(), finalSize);
        mason_visual::Apply(get_strong().as<winrt::Microsoft::UI::Xaml::UIElement>(), m_node, finalSize.Width, finalSize.Height, m_visual);
        return result;
    }
}
