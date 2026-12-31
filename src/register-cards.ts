import { registerRenderer } from './registry-bridge'
import DesktopRunCard from './components/DesktopRunCard'
import ImageCard from './components/ImageCard'

registerRenderer('momai-desktop-run', DesktopRunCard)
registerRenderer('momai-desktop-image', ImageCard)
