/** Every icon the app can render, by name. Add one by dropping an svg in svg/ and adding two lines here. */
import type { ComponentType, SVGProps } from "react";

import Activity from "lucide-static/icons/activity.svg?react";
import AlignCenterHorizontal from "lucide-static/icons/align-center-horizontal.svg?react";
import AlignCenterVertical from "lucide-static/icons/align-center-vertical.svg?react";
import AlignEndHorizontal from "lucide-static/icons/align-end-horizontal.svg?react";
import AlignEndVertical from "lucide-static/icons/align-end-vertical.svg?react";
import AlignStartHorizontal from "lucide-static/icons/align-start-horizontal.svg?react";
import AlignStartVertical from "lucide-static/icons/align-start-vertical.svg?react";
import AppWindow from "lucide-static/icons/app-window.svg?react";
import Archive from "lucide-static/icons/archive.svg?react";
import ArchiveRestore from "lucide-static/icons/archive-restore.svg?react";
import ArrowDown from "lucide-static/icons/arrow-down.svg?react";
import ArrowLeft from "lucide-static/icons/arrow-left.svg?react";
import ArrowLeftRight from "lucide-static/icons/arrow-left-right.svg?react";
import ArrowRight from "lucide-static/icons/arrow-right.svg?react";
import ArrowUp from "lucide-static/icons/arrow-up.svg?react";
import ArrowUpDown from "lucide-static/icons/arrow-up-down.svg?react";
import AtSign from "lucide-static/icons/at-sign.svg?react";
import Award from "lucide-static/icons/award.svg?react";
import Badge from "lucide-static/icons/badge.svg?react";
import BadgeCheck from "lucide-static/icons/badge-check.svg?react";
import BadgeDollarSign from "lucide-static/icons/badge-dollar-sign.svg?react";
import Banknote from "lucide-static/icons/banknote.svg?react";
import Bell from "lucide-static/icons/bell.svg?react";
import BetweenHorizontalEnd from "lucide-static/icons/between-horizontal-end.svg?react";
import BetweenHorizontalStart from "lucide-static/icons/between-horizontal-start.svg?react";
import BetweenVerticalEnd from "lucide-static/icons/between-vertical-end.svg?react";
import BetweenVerticalStart from "lucide-static/icons/between-vertical-start.svg?react";
import Blocks from "lucide-static/icons/blocks.svg?react";
import Bold from "lucide-static/icons/bold.svg?react";
import Bolt from "lucide-static/icons/bolt.svg?react";
import Book from "lucide-static/icons/book.svg?react";
import BookOpen from "lucide-static/icons/book-open.svg?react";
import BookOpenText from "lucide-static/icons/book-open-text.svg?react";
import Bookmark from "lucide-static/icons/bookmark.svg?react";
import BookmarkPlus from "lucide-static/icons/bookmark-plus.svg?react";
import Bot from "lucide-static/icons/bot.svg?react";
import Boxes from "lucide-static/icons/boxes.svg?react";
import Braces from "lucide-static/icons/braces.svg?react";
import Brain from "lucide-static/icons/brain.svg?react";
import Briefcase from "lucide-static/icons/briefcase.svg?react";
import BriefcaseBusiness from "lucide-static/icons/briefcase-business.svg?react";
import BriefcaseMedical from "lucide-static/icons/briefcase-medical.svg?react";
import BringToFront from "lucide-static/icons/bring-to-front.svg?react";
import Brush from "lucide-static/icons/brush.svg?react";
import BrushCleaning from "lucide-static/icons/brush-cleaning.svg?react";
import Bug from "lucide-static/icons/bug.svg?react";
import Building from "lucide-static/icons/building.svg?react";
import Building2 from "lucide-static/icons/building-2.svg?react";
import Calculator from "lucide-static/icons/calculator.svg?react";
import Calendar from "lucide-static/icons/calendar.svg?react";
import CalendarDays from "lucide-static/icons/calendar-days.svg?react";
import Camera from "lucide-static/icons/camera.svg?react";
import CaseSensitive from "lucide-static/icons/case-sensitive.svg?react";
import ChartColumn from "lucide-static/icons/chart-column.svg?react";
import ChartLine from "lucide-static/icons/chart-line.svg?react";
import ChartPie from "lucide-static/icons/chart-pie.svg?react";
import Check from "lucide-static/icons/check.svg?react";
import ChevronDown from "lucide-static/icons/chevron-down.svg?react";
import ChevronFirst from "lucide-static/icons/chevron-first.svg?react";
import ChevronLast from "lucide-static/icons/chevron-last.svg?react";
import ChevronLeft from "lucide-static/icons/chevron-left.svg?react";
import ChevronRight from "lucide-static/icons/chevron-right.svg?react";
import ChevronUp from "lucide-static/icons/chevron-up.svg?react";
import ChevronsDownUp from "lucide-static/icons/chevrons-down-up.svg?react";
import ChevronsUpDown from "lucide-static/icons/chevrons-up-down.svg?react";
import Circle from "lucide-static/icons/circle.svg?react";
import CircleAlert from "lucide-static/icons/circle-alert.svg?react";
import CircleArrowUp from "lucide-static/icons/circle-arrow-up.svg?react";
import CircleCheck from "lucide-static/icons/circle-check.svg?react";
import CircleCheckBig from "lucide-static/icons/circle-check-big.svg?react";
import CircleChevronDown from "lucide-static/icons/circle-chevron-down.svg?react";
import CircleDashed from "lucide-static/icons/circle-dashed.svg?react";
import CircleDollarSign from "lucide-static/icons/circle-dollar-sign.svg?react";
import CirclePause from "lucide-static/icons/circle-pause.svg?react";
import CirclePlay from "lucide-static/icons/circle-play.svg?react";
import CirclePlus from "lucide-static/icons/circle-plus.svg?react";
import CircleQuestionMark from "lucide-static/icons/circle-question-mark.svg?react";
import CircleUser from "lucide-static/icons/circle-user.svg?react";
import CircleX from "lucide-static/icons/circle-x.svg?react";
import Clipboard from "lucide-static/icons/clipboard.svg?react";
import ClipboardCheck from "lucide-static/icons/clipboard-check.svg?react";
import ClipboardClock from "lucide-static/icons/clipboard-clock.svg?react";
import ClipboardList from "lucide-static/icons/clipboard-list.svg?react";
import ClipboardPenLine from "lucide-static/icons/clipboard-pen-line.svg?react";
import ClipboardPlus from "lucide-static/icons/clipboard-plus.svg?react";
import Clock from "lucide-static/icons/clock.svg?react";
import Cloud from "lucide-static/icons/cloud.svg?react";
import CloudCheck from "lucide-static/icons/cloud-check.svg?react";
import CloudOff from "lucide-static/icons/cloud-off.svg?react";
import CloudUpload from "lucide-static/icons/cloud-upload.svg?react";
import Code from "lucide-static/icons/code.svg?react";
import Cog from "lucide-static/icons/cog.svg?react";
import Coins from "lucide-static/icons/coins.svg?react";
import Columns2 from "lucide-static/icons/columns-2.svg?react";
import Columns3 from "lucide-static/icons/columns-3.svg?react";
import Construction from "lucide-static/icons/construction.svg?react";
import Contact from "lucide-static/icons/contact.svg?react";
import Copy from "lucide-static/icons/copy.svg?react";
import CopyPlus from "lucide-static/icons/copy-plus.svg?react";
import Copyright from "lucide-static/icons/copyright.svg?react";
import CornerDownRight from "lucide-static/icons/corner-down-right.svg?react";
import CreditCard from "lucide-static/icons/credit-card.svg?react";
import Crop from "lucide-static/icons/crop.svg?react";
import Database from "lucide-static/icons/database.svg?react";
import Delete from "lucide-static/icons/delete.svg?react";
import Diamond from "lucide-static/icons/diamond.svg?react";
import DollarSign from "lucide-static/icons/dollar-sign.svg?react";
import Download from "lucide-static/icons/download.svg?react";
import DraftingCompass from "lucide-static/icons/drafting-compass.svg?react";
import Droplet from "lucide-static/icons/droplet.svg?react";
import Ellipsis from "lucide-static/icons/ellipsis.svg?react";
import EllipsisVertical from "lucide-static/icons/ellipsis-vertical.svg?react";
import Eraser from "lucide-static/icons/eraser.svg?react";
import ExternalLink from "lucide-static/icons/external-link.svg?react";
import Eye from "lucide-static/icons/eye.svg?react";
import EyeOff from "lucide-static/icons/eye-off.svg?react";
import Factory from "lucide-static/icons/factory.svg?react";
import File from "lucide-static/icons/file.svg?react";
import FileDigit from "lucide-static/icons/file-digit.svg?react";
import FileLock from "lucide-static/icons/file-lock.svg?react";
import FileMinus from "lucide-static/icons/file-minus.svg?react";
import FileOutput from "lucide-static/icons/file-output.svg?react";
import FilePen from "lucide-static/icons/file-pen.svg?react";
import FilePlus from "lucide-static/icons/file-plus.svg?react";
import FileSearch from "lucide-static/icons/file-search.svg?react";
import FileSliders from "lucide-static/icons/file-sliders.svg?react";
import FileText from "lucide-static/icons/file-text.svg?react";
import FileUp from "lucide-static/icons/file-up.svg?react";
import FileX from "lucide-static/icons/file-x.svg?react";
import Files from "lucide-static/icons/files.svg?react";
import Film from "lucide-static/icons/film.svg?react";
import FlaskConical from "lucide-static/icons/flask-conical.svg?react";
import FlipHorizontal2 from "lucide-static/icons/flip-horizontal-2.svg?react";
import Folder from "lucide-static/icons/folder.svg?react";
import FolderBookmark from "lucide-static/icons/folder-bookmark.svg?react";
import FolderInput from "lucide-static/icons/folder-input.svg?react";
import FolderOpen from "lucide-static/icons/folder-open.svg?react";
import FolderPlus from "lucide-static/icons/folder-plus.svg?react";
import FolderUp from "lucide-static/icons/folder-up.svg?react";
import Folders from "lucide-static/icons/folders.svg?react";
import Forklift from "lucide-static/icons/forklift.svg?react";
import FormInput from "lucide-static/icons/form-input.svg?react";
import Fullscreen from "lucide-static/icons/fullscreen.svg?react";
import Gauge from "lucide-static/icons/gauge.svg?react";
import Gavel from "lucide-static/icons/gavel.svg?react";
import Gem from "lucide-static/icons/gem.svg?react";
import Gift from "lucide-static/icons/gift.svg?react";
import GitBranch from "lucide-static/icons/git-branch.svg?react";
import GitFork from "lucide-static/icons/git-fork.svg?react";
import Globe from "lucide-static/icons/globe.svg?react";
import Grape from "lucide-static/icons/grape.svg?react";
import Grid2x2Plus from "lucide-static/icons/grid-2x2-plus.svg?react";
import GripVertical from "lucide-static/icons/grip-vertical.svg?react";
import Hand from "lucide-static/icons/hand.svg?react";
import Handshake from "lucide-static/icons/handshake.svg?react";
import HardDrive from "lucide-static/icons/hard-drive.svg?react";
import HardHat from "lucide-static/icons/hard-hat.svg?react";
import Heading from "lucide-static/icons/heading.svg?react";
import HeartHandshake from "lucide-static/icons/heart-handshake.svg?react";
import HeartPulse from "lucide-static/icons/heart-pulse.svg?react";
import Highlighter from "lucide-static/icons/highlighter.svg?react";
import Hotel from "lucide-static/icons/hotel.svg?react";
import House from "lucide-static/icons/house.svg?react";
import HousePlus from "lucide-static/icons/house-plus.svg?react";
import Image from "lucide-static/icons/image.svg?react";
import ImagePlus from "lucide-static/icons/image-plus.svg?react";
import Images from "lucide-static/icons/images.svg?react";
import Import from "lucide-static/icons/import.svg?react";
import Inbox from "lucide-static/icons/inbox.svg?react";
import InfinityIcon from "lucide-static/icons/infinity.svg?react";
import Info from "lucide-static/icons/info.svg?react";
import Italic from "lucide-static/icons/italic.svg?react";
import Key from "lucide-static/icons/key.svg?react";
import Keyboard from "lucide-static/icons/keyboard.svg?react";
import Landmark from "lucide-static/icons/landmark.svg?react";
import Laptop from "lucide-static/icons/laptop.svg?react";
import Layers from "lucide-static/icons/layers.svg?react";
import LayersMinus from "lucide-static/icons/layers-minus.svg?react";
import LayoutDashboard from "lucide-static/icons/layout-dashboard.svg?react";
import LayoutGrid from "lucide-static/icons/layout-grid.svg?react";
import Leaf from "lucide-static/icons/leaf.svg?react";
import Library from "lucide-static/icons/library.svg?react";
import Lightbulb from "lucide-static/icons/lightbulb.svg?react";
import LineSquiggle from "lucide-static/icons/line-squiggle.svg?react";
import Link from "lucide-static/icons/link.svg?react";
import List from "lucide-static/icons/list.svg?react";
import ListChecks from "lucide-static/icons/list-checks.svg?react";
import ListOrdered from "lucide-static/icons/list-ordered.svg?react";
import ListSortDescending from "lucide-static/icons/list-sort-descending.svg?react";
import ListTodo from "lucide-static/icons/list-todo.svg?react";
import LocateFixed from "lucide-static/icons/locate-fixed.svg?react";
import Lock from "lucide-static/icons/lock.svg?react";
import LockKeyhole from "lucide-static/icons/lock-keyhole.svg?react";
import LockOpen from "lucide-static/icons/lock-open.svg?react";
import LogIn from "lucide-static/icons/log-in.svg?react";
import LogOut from "lucide-static/icons/log-out.svg?react";
import Luggage from "lucide-static/icons/luggage.svg?react";
import Mail from "lucide-static/icons/mail.svg?react";
import Map from "lucide-static/icons/map.svg?react";
import MapPin from "lucide-static/icons/map-pin.svg?react";
import Maximize2 from "lucide-static/icons/maximize-2.svg?react";
import Megaphone from "lucide-static/icons/megaphone.svg?react";
import Menu from "lucide-static/icons/menu.svg?react";
import Merge from "lucide-static/icons/merge.svg?react";
import MessageCircle from "lucide-static/icons/message-circle.svg?react";
import MessageSquare from "lucide-static/icons/message-square.svg?react";
import MessageSquarePlus from "lucide-static/icons/message-square-plus.svg?react";
import MessageSquareText from "lucide-static/icons/message-square-text.svg?react";
import MessagesSquare from "lucide-static/icons/messages-square.svg?react";
import Minus from "lucide-static/icons/minus.svg?react";
import Monitor from "lucide-static/icons/monitor.svg?react";
import MonitorCloud from "lucide-static/icons/monitor-cloud.svg?react";
import MonitorSmartphone from "lucide-static/icons/monitor-smartphone.svg?react";
import Moon from "lucide-static/icons/moon.svg?react";
import Move from "lucide-static/icons/move.svg?react";
import MoveUpRight from "lucide-static/icons/move-up-right.svg?react";
import Music from "lucide-static/icons/music.svg?react";
import Network from "lucide-static/icons/network.svg?react";
import Newspaper from "lucide-static/icons/newspaper.svg?react";
import Package from "lucide-static/icons/package.svg?react";
import Package2 from "lucide-static/icons/package-2.svg?react";
import PaintBucket from "lucide-static/icons/paint-bucket.svg?react";
import Palette from "lucide-static/icons/palette.svg?react";
import PanelLeft from "lucide-static/icons/panel-left.svg?react";
import PanelRight from "lucide-static/icons/panel-right.svg?react";
import PanelsTopLeft from "lucide-static/icons/panels-top-left.svg?react";
import Paperclip from "lucide-static/icons/paperclip.svg?react";
import PartyPopper from "lucide-static/icons/party-popper.svg?react";
import Pause from "lucide-static/icons/pause.svg?react";
import PenTool from "lucide-static/icons/pen-tool.svg?react";
import Pencil from "lucide-static/icons/pencil.svg?react";
import PencilRuler from "lucide-static/icons/pencil-ruler.svg?react";
import Percent from "lucide-static/icons/percent.svg?react";
import Phone from "lucide-static/icons/phone.svg?react";
import PictureInPicture from "lucide-static/icons/picture-in-picture.svg?react";
import PiggyBank from "lucide-static/icons/piggy-bank.svg?react";
import Pill from "lucide-static/icons/pill.svg?react";
import Pin from "lucide-static/icons/pin.svg?react";
import Pipette from "lucide-static/icons/pipette.svg?react";
import Plane from "lucide-static/icons/plane.svg?react";
import Play from "lucide-static/icons/play.svg?react";
import Plug from "lucide-static/icons/plug.svg?react";
import Plus from "lucide-static/icons/plus.svg?react";
import Pointer from "lucide-static/icons/pointer.svg?react";
import Power from "lucide-static/icons/power.svg?react";
import Presentation from "lucide-static/icons/presentation.svg?react";
import Printer from "lucide-static/icons/printer.svg?react";
import Puzzle from "lucide-static/icons/puzzle.svg?react";
import Receipt from "lucide-static/icons/receipt.svg?react";
import ReceiptText from "lucide-static/icons/receipt-text.svg?react";
import Recycle from "lucide-static/icons/recycle.svg?react";
import Redo2 from "lucide-static/icons/redo-2.svg?react";
import RefreshCw from "lucide-static/icons/refresh-cw.svg?react";
import RefreshCwOff from "lucide-static/icons/refresh-cw-off.svg?react";
import Replace from "lucide-static/icons/replace.svg?react";
import ReplaceAll from "lucide-static/icons/replace-all.svg?react";
import Rocket from "lucide-static/icons/rocket.svg?react";
import RotateCcw from "lucide-static/icons/rotate-ccw.svg?react";
import RotateCcwClock from "lucide-static/icons/rotate-ccw-clock.svg?react";
import RotateCw from "lucide-static/icons/rotate-cw.svg?react";
import RotateCwSquare from "lucide-static/icons/rotate-cw-square.svg?react";
import Route from "lucide-static/icons/route.svg?react";
import Rows2 from "lucide-static/icons/rows-2.svg?react";
import Rows3 from "lucide-static/icons/rows-3.svg?react";
import Ruler from "lucide-static/icons/ruler.svg?react";
import Save from "lucide-static/icons/save.svg?react";
import SaveAll from "lucide-static/icons/save-all.svg?react";
import Scale from "lucide-static/icons/scale.svg?react";
import Scan from "lucide-static/icons/scan.svg?react";
import ScanLine from "lucide-static/icons/scan-line.svg?react";
import ScanText from "lucide-static/icons/scan-text.svg?react";
import School from "lucide-static/icons/school.svg?react";
import Scissors from "lucide-static/icons/scissors.svg?react";
import ScrollText from "lucide-static/icons/scroll-text.svg?react";
import Search from "lucide-static/icons/search.svg?react";
import Send from "lucide-static/icons/send.svg?react";
import SendToBack from "lucide-static/icons/send-to-back.svg?react";
import Server from "lucide-static/icons/server.svg?react";
import Settings from "lucide-static/icons/settings.svg?react";
import Shapes from "lucide-static/icons/shapes.svg?react";
import Share2 from "lucide-static/icons/share-2.svg?react";
import Shield from "lucide-static/icons/shield.svg?react";
import ShieldAlert from "lucide-static/icons/shield-alert.svg?react";
import ShieldCheck from "lucide-static/icons/shield-check.svg?react";
import ShieldOff from "lucide-static/icons/shield-off.svg?react";
import ShieldPlus from "lucide-static/icons/shield-plus.svg?react";
import ShieldUser from "lucide-static/icons/shield-user.svg?react";
import ShoppingCart from "lucide-static/icons/shopping-cart.svg?react";
import Shrink from "lucide-static/icons/shrink.svg?react";
import Sigma from "lucide-static/icons/sigma.svg?react";
import Signature from "lucide-static/icons/signature.svg?react";
import Siren from "lucide-static/icons/siren.svg?react";
import Slash from "lucide-static/icons/slash.svg?react";
import SlidersHorizontal from "lucide-static/icons/sliders-horizontal.svg?react";
import Sparkle from "lucide-static/icons/sparkle.svg?react";
import Sparkles from "lucide-static/icons/sparkles.svg?react";
import Spline from "lucide-static/icons/spline.svg?react";
import Split from "lucide-static/icons/split.svg?react";
import Square from "lucide-static/icons/square.svg?react";
import SquareArrowDown from "lucide-static/icons/square-arrow-down.svg?react";
import SquareCheck from "lucide-static/icons/square-check.svg?react";
import SquareDashed from "lucide-static/icons/square-dashed.svg?react";
import SquarePen from "lucide-static/icons/square-pen.svg?react";
import SquareSplitVertical from "lucide-static/icons/square-split-vertical.svg?react";
import Stamp from "lucide-static/icons/stamp.svg?react";
import Star from "lucide-static/icons/star.svg?react";
import Stethoscope from "lucide-static/icons/stethoscope.svg?react";
import StickyNote from "lucide-static/icons/sticky-note.svg?react";
import Store from "lucide-static/icons/store.svg?react";
import Strikethrough from "lucide-static/icons/strikethrough.svg?react";
import Sun from "lucide-static/icons/sun.svg?react";
import Sunset from "lucide-static/icons/sunset.svg?react";
import Syringe from "lucide-static/icons/syringe.svg?react";
import Table from "lucide-static/icons/table.svg?react";
import TableColumnsSplit from "lucide-static/icons/table-columns-split.svg?react";
import TableOfContents from "lucide-static/icons/table-of-contents.svg?react";
import TabletSmartphone from "lucide-static/icons/tablet-smartphone.svg?react";
import Tag from "lucide-static/icons/tag.svg?react";
import Tags from "lucide-static/icons/tags.svg?react";
import Terminal from "lucide-static/icons/terminal.svg?react";
import TextAlignCenter from "lucide-static/icons/text-align-center.svg?react";
import TextAlignEnd from "lucide-static/icons/text-align-end.svg?react";
import TextAlignStart from "lucide-static/icons/text-align-start.svg?react";
import TextWrap from "lucide-static/icons/text-wrap.svg?react";
import ThumbsUp from "lucide-static/icons/thumbs-up.svg?react";
import Ticket from "lucide-static/icons/ticket.svg?react";
import Timeline from "lucide-static/icons/timeline.svg?react";
import Tractor from "lucide-static/icons/tractor.svg?react";
import Trash from "lucide-static/icons/trash.svg?react";
import TrendingDown from "lucide-static/icons/trending-down.svg?react";
import TrendingUp from "lucide-static/icons/trending-up.svg?react";
import Triangle from "lucide-static/icons/triangle.svg?react";
import TriangleAlert from "lucide-static/icons/triangle-alert.svg?react";
import Trophy from "lucide-static/icons/trophy.svg?react";
import Truck from "lucide-static/icons/truck.svg?react";
import Type from "lucide-static/icons/type.svg?react";
import Underline from "lucide-static/icons/underline.svg?react";
import Undo2 from "lucide-static/icons/undo-2.svg?react";
import Unlink from "lucide-static/icons/unlink.svg?react";
import Upload from "lucide-static/icons/upload.svg?react";
import Usb from "lucide-static/icons/usb.svg?react";
import User from "lucide-static/icons/user.svg?react";
import UserCheck from "lucide-static/icons/user-check.svg?react";
import UserCog from "lucide-static/icons/user-cog.svg?react";
import UserMinus from "lucide-static/icons/user-minus.svg?react";
import UserPlus from "lucide-static/icons/user-plus.svg?react";
import UserX from "lucide-static/icons/user-x.svg?react";
import Users from "lucide-static/icons/users.svg?react";
import UsersRound from "lucide-static/icons/users-round.svg?react";
import Utensils from "lucide-static/icons/utensils.svg?react";
import Video from "lucide-static/icons/video.svg?react";
import Volume2 from "lucide-static/icons/volume-2.svg?react";
import Wallet from "lucide-static/icons/wallet.svg?react";
import WalletCards from "lucide-static/icons/wallet-cards.svg?react";
import Warehouse from "lucide-static/icons/warehouse.svg?react";
import WholeWord from "lucide-static/icons/whole-word.svg?react";
import Workflow from "lucide-static/icons/workflow.svg?react";
import Webhook from "lucide-static/icons/webhook.svg?react";
import Wrench from "lucide-static/icons/wrench.svg?react";
import X from "lucide-static/icons/x.svg?react";
import Zap from "lucide-static/icons/zap.svg?react";
import ZoomIn from "lucide-static/icons/zoom-in.svg?react";
import ZoomOut from "lucide-static/icons/zoom-out.svg?react";

import AnnotationOff from "@editor/icons/svg/stirling/annotation-off.svg?react";
import Api from "@editor/icons/svg/stirling/api.svg?react";
import Automate from "@editor/icons/svg/stirling/automate.svg?react";
import Cpu from "@editor/icons/svg/stirling/cpu.svg?react";
import Editor from "@editor/icons/svg/stirling/editor.svg?react";
import FileConvert from "@editor/icons/svg/stirling/file-convert.svg?react";
import FileDocArchive from "@editor/icons/svg/stirling/file-doc-archive.svg?react";
import FileDocCode from "@editor/icons/svg/stirling/file-doc-code.svg?react";
import FileDocImage from "@editor/icons/svg/stirling/file-doc-image.svg?react";
import FileDocSheet from "@editor/icons/svg/stirling/file-doc-sheet.svg?react";
import FileDocText from "@editor/icons/svg/stirling/file-doc-text.svg?react";
import FileHtml from "@editor/icons/svg/stirling/file-html.svg?react";
import FileLockOpen from "@editor/icons/svg/stirling/file-lock-open.svg?react";
import FormScan from "@editor/icons/svg/stirling/form-scan.svg?react";
import FilePdf from "@editor/icons/svg/stirling/file-pdf.svg?react";
import Ftp from "@editor/icons/svg/stirling/ftp.svg?react";
import ImageCompare from "@editor/icons/svg/stirling/image-compare.svg?react";
import LineWeight from "@editor/icons/svg/stirling/line-weight.svg?react";
import LockOpenPassword from "@editor/icons/svg/stirling/lock-open-password.svg?react";
import LockPassword from "@editor/icons/svg/stirling/lock-password.svg?react";
import MoveItemDown from "@editor/icons/svg/stirling/move-item-down.svg?react";
import OverlayPages from "@editor/icons/svg/stirling/overlay-pages.svg?react";
import Password from "@editor/icons/svg/stirling/password.svg?react";
import Polyline from "@editor/icons/svg/stirling/polyline.svg?react";
import QrCode from "@editor/icons/svg/stirling/qr-code.svg?react";
import Redact from "@editor/icons/svg/stirling/redact.svg?react";
import RadioChecked from "@editor/icons/svg/stirling/radio-checked.svg?react";
import RemoveSelection from "@editor/icons/svg/stirling/remove-selection.svg?react";
import ReplaceText from "@editor/icons/svg/stirling/replace-text.svg?react";
import SelectAll from "@editor/icons/svg/stirling/select-all.svg?react";
import Sftp from "@editor/icons/svg/stirling/sftp.svg?react";
import SinglePage from "@editor/icons/svg/stirling/single-page.svg?react";
import StirlingMark from "@editor/icons/svg/stirling/stirling-mark.svg?react";
import StirlingMarkThinking from "@editor/icons/svg/stirling/stirling-mark-thinking.svg?react";
import StirlingTile from "@editor/icons/svg/stirling/stirling-tile.svg?react";
import UniversalAccess from "@editor/icons/svg/stirling/universal-access.svg?react";
import UsersPlus from "@editor/icons/svg/stirling/users-plus.svg?react";
import Watermark from "@editor/icons/svg/stirling/watermark.svg?react";

import Apple from "@editor/icons/svg/third-party/apple.svg?react";
import Authentik from "@editor/icons/svg/third-party/authentik.svg?react";
import Box from "@editor/icons/svg/third-party/box.svg?react";
import Clamav from "@editor/icons/svg/third-party/clamav.svg?react";
import Cloudmersive from "@editor/icons/svg/third-party/cloudmersive.svg?react";
import Cloudmersiveadvanced from "@editor/icons/svg/third-party/cloudmersiveadvanced.svg?react";
import Cloudron from "@editor/icons/svg/third-party/cloudron.svg?react";
import Confluence from "@editor/icons/svg/third-party/confluence.svg?react";
import Consigno from "@editor/icons/svg/third-party/consigno.svg?react";
import Discord from "@editor/icons/svg/third-party/discord.svg?react";
import Dropbox from "@editor/icons/svg/third-party/dropbox.svg?react";
import Elastic from "@editor/icons/svg/third-party/elastic.svg?react";
import Github from "@editor/icons/svg/third-party/github.svg?react";
import Google from "@editor/icons/svg/third-party/google.svg?react";
import Googlechat from "@editor/icons/svg/third-party/googlechat.svg?react";
import Googledrive from "@editor/icons/svg/third-party/googledrive.svg?react";
import Jira from "@editor/icons/svg/third-party/jira.svg?react";
import Keycloak from "@editor/icons/svg/third-party/keycloak.svg?react";
import Linux from "@editor/icons/svg/third-party/linux.svg?react";
import Mailgun from "@editor/icons/svg/third-party/mailgun.svg?react";
import Microsoft from "@editor/icons/svg/third-party/microsoft.svg?react";
import N8n from "@editor/icons/svg/third-party/n8n.svg?react";
import Nextcloud from "@editor/icons/svg/third-party/nextcloud.svg?react";
import Onedrive from "@editor/icons/svg/third-party/onedrive.svg?react";
import Presidio from "@editor/icons/svg/third-party/presidio.svg?react";
import Purview from "@editor/icons/svg/third-party/purview.svg?react";
import S3 from "@editor/icons/svg/third-party/s3.svg?react";
import Sendgrid from "@editor/icons/svg/third-party/sendgrid.svg?react";
import Sharepoint from "@editor/icons/svg/third-party/sharepoint.svg?react";
import Slack from "@editor/icons/svg/third-party/slack.svg?react";
import Splunk from "@editor/icons/svg/third-party/splunk.svg?react";
import Sumologic from "@editor/icons/svg/third-party/sumologic.svg?react";
import Teams from "@editor/icons/svg/third-party/teams.svg?react";
import Windows from "@editor/icons/svg/third-party/windows.svg?react";
import Zapier from "@editor/icons/svg/third-party/zapier.svg?react";

type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

interface IconEntry {
  Component: IconComponent;
  /** Where the drawing comes from: lucide, our own svg/stirling, or a brand mark that keeps its own colours. */
  kind: "lucide" | "stirling" | "brand";
}

export const ICONS = {
  activity: { Component: Activity, kind: "lucide" },
  "align-center-horizontal": {
    Component: AlignCenterHorizontal,
    kind: "lucide",
  },
  "align-center-vertical": { Component: AlignCenterVertical, kind: "lucide" },
  "align-end-horizontal": { Component: AlignEndHorizontal, kind: "lucide" },
  "align-end-vertical": { Component: AlignEndVertical, kind: "lucide" },
  "align-start-horizontal": { Component: AlignStartHorizontal, kind: "lucide" },
  "align-start-vertical": { Component: AlignStartVertical, kind: "lucide" },
  "app-window": { Component: AppWindow, kind: "lucide" },
  archive: { Component: Archive, kind: "lucide" },
  "archive-restore": { Component: ArchiveRestore, kind: "lucide" },
  "arrow-down": { Component: ArrowDown, kind: "lucide" },
  "arrow-left": { Component: ArrowLeft, kind: "lucide" },
  "arrow-left-right": { Component: ArrowLeftRight, kind: "lucide" },
  "arrow-right": { Component: ArrowRight, kind: "lucide" },
  "arrow-up": { Component: ArrowUp, kind: "lucide" },
  "arrow-up-down": { Component: ArrowUpDown, kind: "lucide" },
  "at-sign": { Component: AtSign, kind: "lucide" },
  award: { Component: Award, kind: "lucide" },
  badge: { Component: Badge, kind: "lucide" },
  "badge-check": { Component: BadgeCheck, kind: "lucide" },
  "badge-dollar-sign": { Component: BadgeDollarSign, kind: "lucide" },
  banknote: { Component: Banknote, kind: "lucide" },
  bell: { Component: Bell, kind: "lucide" },
  "between-horizontal-end": { Component: BetweenHorizontalEnd, kind: "lucide" },
  "between-horizontal-start": {
    Component: BetweenHorizontalStart,
    kind: "lucide",
  },
  "between-vertical-end": { Component: BetweenVerticalEnd, kind: "lucide" },
  "between-vertical-start": { Component: BetweenVerticalStart, kind: "lucide" },
  blocks: { Component: Blocks, kind: "lucide" },
  bold: { Component: Bold, kind: "lucide" },
  bolt: { Component: Bolt, kind: "lucide" },
  book: { Component: Book, kind: "lucide" },
  "book-open": { Component: BookOpen, kind: "lucide" },
  "book-open-text": { Component: BookOpenText, kind: "lucide" },
  bookmark: { Component: Bookmark, kind: "lucide" },
  "bookmark-plus": { Component: BookmarkPlus, kind: "lucide" },
  bot: { Component: Bot, kind: "lucide" },
  boxes: { Component: Boxes, kind: "lucide" },
  braces: { Component: Braces, kind: "lucide" },
  brain: { Component: Brain, kind: "lucide" },
  briefcase: { Component: Briefcase, kind: "lucide" },
  "briefcase-business": { Component: BriefcaseBusiness, kind: "lucide" },
  "briefcase-medical": { Component: BriefcaseMedical, kind: "lucide" },
  "bring-to-front": { Component: BringToFront, kind: "lucide" },
  brush: { Component: Brush, kind: "lucide" },
  "brush-cleaning": { Component: BrushCleaning, kind: "lucide" },
  bug: { Component: Bug, kind: "lucide" },
  building: { Component: Building, kind: "lucide" },
  "building-2": { Component: Building2, kind: "lucide" },
  calculator: { Component: Calculator, kind: "lucide" },
  calendar: { Component: Calendar, kind: "lucide" },
  "calendar-days": { Component: CalendarDays, kind: "lucide" },
  camera: { Component: Camera, kind: "lucide" },
  "case-sensitive": { Component: CaseSensitive, kind: "lucide" },
  "chart-column": { Component: ChartColumn, kind: "lucide" },
  "chart-line": { Component: ChartLine, kind: "lucide" },
  "chart-pie": { Component: ChartPie, kind: "lucide" },
  check: { Component: Check, kind: "lucide" },
  "chevron-down": { Component: ChevronDown, kind: "lucide" },
  "chevron-first": { Component: ChevronFirst, kind: "lucide" },
  "chevron-last": { Component: ChevronLast, kind: "lucide" },
  "chevron-left": { Component: ChevronLeft, kind: "lucide" },
  "chevron-right": { Component: ChevronRight, kind: "lucide" },
  "chevron-up": { Component: ChevronUp, kind: "lucide" },
  "chevrons-down-up": { Component: ChevronsDownUp, kind: "lucide" },
  "chevrons-up-down": { Component: ChevronsUpDown, kind: "lucide" },
  circle: { Component: Circle, kind: "lucide" },
  "circle-alert": { Component: CircleAlert, kind: "lucide" },
  "circle-arrow-up": { Component: CircleArrowUp, kind: "lucide" },
  "circle-check": { Component: CircleCheck, kind: "lucide" },
  "circle-check-big": { Component: CircleCheckBig, kind: "lucide" },
  "circle-chevron-down": { Component: CircleChevronDown, kind: "lucide" },
  "circle-dashed": { Component: CircleDashed, kind: "lucide" },
  "circle-dollar-sign": { Component: CircleDollarSign, kind: "lucide" },
  "circle-pause": { Component: CirclePause, kind: "lucide" },
  "circle-play": { Component: CirclePlay, kind: "lucide" },
  "circle-plus": { Component: CirclePlus, kind: "lucide" },
  "circle-question-mark": { Component: CircleQuestionMark, kind: "lucide" },
  "circle-user": { Component: CircleUser, kind: "lucide" },
  "circle-x": { Component: CircleX, kind: "lucide" },
  clipboard: { Component: Clipboard, kind: "lucide" },
  "clipboard-check": { Component: ClipboardCheck, kind: "lucide" },
  "clipboard-clock": { Component: ClipboardClock, kind: "lucide" },
  "clipboard-list": { Component: ClipboardList, kind: "lucide" },
  "clipboard-pen-line": { Component: ClipboardPenLine, kind: "lucide" },
  "clipboard-plus": { Component: ClipboardPlus, kind: "lucide" },
  clock: { Component: Clock, kind: "lucide" },
  cloud: { Component: Cloud, kind: "lucide" },
  "cloud-check": { Component: CloudCheck, kind: "lucide" },
  "cloud-off": { Component: CloudOff, kind: "lucide" },
  "cloud-upload": { Component: CloudUpload, kind: "lucide" },
  code: { Component: Code, kind: "lucide" },
  cog: { Component: Cog, kind: "lucide" },
  coins: { Component: Coins, kind: "lucide" },
  "columns-2": { Component: Columns2, kind: "lucide" },
  "columns-3": { Component: Columns3, kind: "lucide" },
  construction: { Component: Construction, kind: "lucide" },
  contact: { Component: Contact, kind: "lucide" },
  copy: { Component: Copy, kind: "lucide" },
  "copy-plus": { Component: CopyPlus, kind: "lucide" },
  copyright: { Component: Copyright, kind: "lucide" },
  "corner-down-right": { Component: CornerDownRight, kind: "lucide" },
  "credit-card": { Component: CreditCard, kind: "lucide" },
  crop: { Component: Crop, kind: "lucide" },
  database: { Component: Database, kind: "lucide" },
  delete: { Component: Delete, kind: "lucide" },
  diamond: { Component: Diamond, kind: "lucide" },
  "dollar-sign": { Component: DollarSign, kind: "lucide" },
  download: { Component: Download, kind: "lucide" },
  "drafting-compass": { Component: DraftingCompass, kind: "lucide" },
  droplet: { Component: Droplet, kind: "lucide" },
  ellipsis: { Component: Ellipsis, kind: "lucide" },
  "ellipsis-vertical": { Component: EllipsisVertical, kind: "lucide" },
  eraser: { Component: Eraser, kind: "lucide" },
  "external-link": { Component: ExternalLink, kind: "lucide" },
  eye: { Component: Eye, kind: "lucide" },
  "eye-off": { Component: EyeOff, kind: "lucide" },
  factory: { Component: Factory, kind: "lucide" },
  file: { Component: File, kind: "lucide" },
  "file-digit": { Component: FileDigit, kind: "lucide" },
  "file-lock": { Component: FileLock, kind: "lucide" },
  "file-minus": { Component: FileMinus, kind: "lucide" },
  "file-output": { Component: FileOutput, kind: "lucide" },
  "file-pen": { Component: FilePen, kind: "lucide" },
  "file-plus": { Component: FilePlus, kind: "lucide" },
  "file-search": { Component: FileSearch, kind: "lucide" },
  "file-sliders": { Component: FileSliders, kind: "lucide" },
  "file-text": { Component: FileText, kind: "lucide" },
  "file-up": { Component: FileUp, kind: "lucide" },
  "file-x": { Component: FileX, kind: "lucide" },
  files: { Component: Files, kind: "lucide" },
  film: { Component: Film, kind: "lucide" },
  "flask-conical": { Component: FlaskConical, kind: "lucide" },
  "flip-horizontal-2": { Component: FlipHorizontal2, kind: "lucide" },
  folder: { Component: Folder, kind: "lucide" },
  "folder-bookmark": { Component: FolderBookmark, kind: "lucide" },
  "folder-input": { Component: FolderInput, kind: "lucide" },
  "folder-open": { Component: FolderOpen, kind: "lucide" },
  "folder-plus": { Component: FolderPlus, kind: "lucide" },
  "folder-up": { Component: FolderUp, kind: "lucide" },
  folders: { Component: Folders, kind: "lucide" },
  forklift: { Component: Forklift, kind: "lucide" },
  "form-input": { Component: FormInput, kind: "lucide" },
  fullscreen: { Component: Fullscreen, kind: "lucide" },
  gauge: { Component: Gauge, kind: "lucide" },
  gavel: { Component: Gavel, kind: "lucide" },
  gem: { Component: Gem, kind: "lucide" },
  gift: { Component: Gift, kind: "lucide" },
  "git-branch": { Component: GitBranch, kind: "lucide" },
  "git-fork": { Component: GitFork, kind: "lucide" },
  globe: { Component: Globe, kind: "lucide" },
  grape: { Component: Grape, kind: "lucide" },
  "grid-2x2-plus": { Component: Grid2x2Plus, kind: "lucide" },
  "grip-vertical": { Component: GripVertical, kind: "lucide" },
  hand: { Component: Hand, kind: "lucide" },
  handshake: { Component: Handshake, kind: "lucide" },
  "hard-drive": { Component: HardDrive, kind: "lucide" },
  "hard-hat": { Component: HardHat, kind: "lucide" },
  heading: { Component: Heading, kind: "lucide" },
  "heart-handshake": { Component: HeartHandshake, kind: "lucide" },
  "heart-pulse": { Component: HeartPulse, kind: "lucide" },
  highlighter: { Component: Highlighter, kind: "lucide" },
  hotel: { Component: Hotel, kind: "lucide" },
  house: { Component: House, kind: "lucide" },
  "house-plus": { Component: HousePlus, kind: "lucide" },
  image: { Component: Image, kind: "lucide" },
  "image-plus": { Component: ImagePlus, kind: "lucide" },
  images: { Component: Images, kind: "lucide" },
  import: { Component: Import, kind: "lucide" },
  inbox: { Component: Inbox, kind: "lucide" },
  infinity: { Component: InfinityIcon, kind: "lucide" },
  info: { Component: Info, kind: "lucide" },
  italic: { Component: Italic, kind: "lucide" },
  key: { Component: Key, kind: "lucide" },
  keyboard: { Component: Keyboard, kind: "lucide" },
  landmark: { Component: Landmark, kind: "lucide" },
  laptop: { Component: Laptop, kind: "lucide" },
  layers: { Component: Layers, kind: "lucide" },
  "layers-minus": { Component: LayersMinus, kind: "lucide" },
  "layout-dashboard": { Component: LayoutDashboard, kind: "lucide" },
  "layout-grid": { Component: LayoutGrid, kind: "lucide" },
  leaf: { Component: Leaf, kind: "lucide" },
  library: { Component: Library, kind: "lucide" },
  lightbulb: { Component: Lightbulb, kind: "lucide" },
  "line-squiggle": { Component: LineSquiggle, kind: "lucide" },
  link: { Component: Link, kind: "lucide" },
  list: { Component: List, kind: "lucide" },
  "list-checks": { Component: ListChecks, kind: "lucide" },
  "list-ordered": { Component: ListOrdered, kind: "lucide" },
  "list-sort-descending": { Component: ListSortDescending, kind: "lucide" },
  "list-todo": { Component: ListTodo, kind: "lucide" },
  "locate-fixed": { Component: LocateFixed, kind: "lucide" },
  lock: { Component: Lock, kind: "lucide" },
  "lock-keyhole": { Component: LockKeyhole, kind: "lucide" },
  "lock-open": { Component: LockOpen, kind: "lucide" },
  "log-in": { Component: LogIn, kind: "lucide" },
  "log-out": { Component: LogOut, kind: "lucide" },
  luggage: { Component: Luggage, kind: "lucide" },
  mail: { Component: Mail, kind: "lucide" },
  map: { Component: Map, kind: "lucide" },
  "map-pin": { Component: MapPin, kind: "lucide" },
  "maximize-2": { Component: Maximize2, kind: "lucide" },
  megaphone: { Component: Megaphone, kind: "lucide" },
  menu: { Component: Menu, kind: "lucide" },
  merge: { Component: Merge, kind: "lucide" },
  "message-circle": { Component: MessageCircle, kind: "lucide" },
  "message-square": { Component: MessageSquare, kind: "lucide" },
  "message-square-plus": { Component: MessageSquarePlus, kind: "lucide" },
  "message-square-text": { Component: MessageSquareText, kind: "lucide" },
  "messages-square": { Component: MessagesSquare, kind: "lucide" },
  minus: { Component: Minus, kind: "lucide" },
  monitor: { Component: Monitor, kind: "lucide" },
  "monitor-cloud": { Component: MonitorCloud, kind: "lucide" },
  "monitor-smartphone": { Component: MonitorSmartphone, kind: "lucide" },
  moon: { Component: Moon, kind: "lucide" },
  move: { Component: Move, kind: "lucide" },
  "move-up-right": { Component: MoveUpRight, kind: "lucide" },
  music: { Component: Music, kind: "lucide" },
  network: { Component: Network, kind: "lucide" },
  newspaper: { Component: Newspaper, kind: "lucide" },
  package: { Component: Package, kind: "lucide" },
  "package-2": { Component: Package2, kind: "lucide" },
  "paint-bucket": { Component: PaintBucket, kind: "lucide" },
  palette: { Component: Palette, kind: "lucide" },
  "panel-left": { Component: PanelLeft, kind: "lucide" },
  "panel-right": { Component: PanelRight, kind: "lucide" },
  "panels-top-left": { Component: PanelsTopLeft, kind: "lucide" },
  paperclip: { Component: Paperclip, kind: "lucide" },
  "party-popper": { Component: PartyPopper, kind: "lucide" },
  pause: { Component: Pause, kind: "lucide" },
  "pen-tool": { Component: PenTool, kind: "lucide" },
  pencil: { Component: Pencil, kind: "lucide" },
  "pencil-ruler": { Component: PencilRuler, kind: "lucide" },
  percent: { Component: Percent, kind: "lucide" },
  phone: { Component: Phone, kind: "lucide" },
  "picture-in-picture": { Component: PictureInPicture, kind: "lucide" },
  "piggy-bank": { Component: PiggyBank, kind: "lucide" },
  pill: { Component: Pill, kind: "lucide" },
  pin: { Component: Pin, kind: "lucide" },
  pipette: { Component: Pipette, kind: "lucide" },
  plane: { Component: Plane, kind: "lucide" },
  play: { Component: Play, kind: "lucide" },
  plug: { Component: Plug, kind: "lucide" },
  plus: { Component: Plus, kind: "lucide" },
  pointer: { Component: Pointer, kind: "lucide" },
  power: { Component: Power, kind: "lucide" },
  presentation: { Component: Presentation, kind: "lucide" },
  printer: { Component: Printer, kind: "lucide" },
  puzzle: { Component: Puzzle, kind: "lucide" },
  receipt: { Component: Receipt, kind: "lucide" },
  "receipt-text": { Component: ReceiptText, kind: "lucide" },
  recycle: { Component: Recycle, kind: "lucide" },
  "redo-2": { Component: Redo2, kind: "lucide" },
  "refresh-cw": { Component: RefreshCw, kind: "lucide" },
  "refresh-cw-off": { Component: RefreshCwOff, kind: "lucide" },
  replace: { Component: Replace, kind: "lucide" },
  "replace-all": { Component: ReplaceAll, kind: "lucide" },
  rocket: { Component: Rocket, kind: "lucide" },
  "rotate-ccw": { Component: RotateCcw, kind: "lucide" },
  "rotate-ccw-clock": { Component: RotateCcwClock, kind: "lucide" },
  "rotate-cw": { Component: RotateCw, kind: "lucide" },
  "rotate-cw-square": { Component: RotateCwSquare, kind: "lucide" },
  route: { Component: Route, kind: "lucide" },
  "rows-2": { Component: Rows2, kind: "lucide" },
  "rows-3": { Component: Rows3, kind: "lucide" },
  ruler: { Component: Ruler, kind: "lucide" },
  save: { Component: Save, kind: "lucide" },
  "save-all": { Component: SaveAll, kind: "lucide" },
  scale: { Component: Scale, kind: "lucide" },
  scan: { Component: Scan, kind: "lucide" },
  "scan-line": { Component: ScanLine, kind: "lucide" },
  "scan-text": { Component: ScanText, kind: "lucide" },
  school: { Component: School, kind: "lucide" },
  scissors: { Component: Scissors, kind: "lucide" },
  "scroll-text": { Component: ScrollText, kind: "lucide" },
  search: { Component: Search, kind: "lucide" },
  send: { Component: Send, kind: "lucide" },
  "send-to-back": { Component: SendToBack, kind: "lucide" },
  server: { Component: Server, kind: "lucide" },
  settings: { Component: Settings, kind: "lucide" },
  shapes: { Component: Shapes, kind: "lucide" },
  "share-2": { Component: Share2, kind: "lucide" },
  shield: { Component: Shield, kind: "lucide" },
  "shield-alert": { Component: ShieldAlert, kind: "lucide" },
  "shield-check": { Component: ShieldCheck, kind: "lucide" },
  "shield-off": { Component: ShieldOff, kind: "lucide" },
  "shield-plus": { Component: ShieldPlus, kind: "lucide" },
  "shield-user": { Component: ShieldUser, kind: "lucide" },
  "shopping-cart": { Component: ShoppingCart, kind: "lucide" },
  shrink: { Component: Shrink, kind: "lucide" },
  sigma: { Component: Sigma, kind: "lucide" },
  signature: { Component: Signature, kind: "lucide" },
  siren: { Component: Siren, kind: "lucide" },
  slash: { Component: Slash, kind: "lucide" },
  "sliders-horizontal": { Component: SlidersHorizontal, kind: "lucide" },
  sparkle: { Component: Sparkle, kind: "lucide" },
  sparkles: { Component: Sparkles, kind: "lucide" },
  spline: { Component: Spline, kind: "lucide" },
  split: { Component: Split, kind: "lucide" },
  square: { Component: Square, kind: "lucide" },
  "square-arrow-down": { Component: SquareArrowDown, kind: "lucide" },
  "square-check": { Component: SquareCheck, kind: "lucide" },
  "square-dashed": { Component: SquareDashed, kind: "lucide" },
  "square-pen": { Component: SquarePen, kind: "lucide" },
  "square-split-vertical": { Component: SquareSplitVertical, kind: "lucide" },
  stamp: { Component: Stamp, kind: "lucide" },
  star: { Component: Star, kind: "lucide" },
  stethoscope: { Component: Stethoscope, kind: "lucide" },
  "sticky-note": { Component: StickyNote, kind: "lucide" },
  store: { Component: Store, kind: "lucide" },
  strikethrough: { Component: Strikethrough, kind: "lucide" },
  sun: { Component: Sun, kind: "lucide" },
  sunset: { Component: Sunset, kind: "lucide" },
  syringe: { Component: Syringe, kind: "lucide" },
  table: { Component: Table, kind: "lucide" },
  "table-columns-split": { Component: TableColumnsSplit, kind: "lucide" },
  "table-of-contents": { Component: TableOfContents, kind: "lucide" },
  "tablet-smartphone": { Component: TabletSmartphone, kind: "lucide" },
  tag: { Component: Tag, kind: "lucide" },
  tags: { Component: Tags, kind: "lucide" },
  terminal: { Component: Terminal, kind: "lucide" },
  "text-align-center": { Component: TextAlignCenter, kind: "lucide" },
  "text-align-end": { Component: TextAlignEnd, kind: "lucide" },
  "text-align-start": { Component: TextAlignStart, kind: "lucide" },
  "text-wrap": { Component: TextWrap, kind: "lucide" },
  "thumbs-up": { Component: ThumbsUp, kind: "lucide" },
  ticket: { Component: Ticket, kind: "lucide" },
  timeline: { Component: Timeline, kind: "lucide" },
  tractor: { Component: Tractor, kind: "lucide" },
  trash: { Component: Trash, kind: "lucide" },
  "trending-down": { Component: TrendingDown, kind: "lucide" },
  "trending-up": { Component: TrendingUp, kind: "lucide" },
  triangle: { Component: Triangle, kind: "lucide" },
  "triangle-alert": { Component: TriangleAlert, kind: "lucide" },
  trophy: { Component: Trophy, kind: "lucide" },
  truck: { Component: Truck, kind: "lucide" },
  type: { Component: Type, kind: "lucide" },
  underline: { Component: Underline, kind: "lucide" },
  "undo-2": { Component: Undo2, kind: "lucide" },
  unlink: { Component: Unlink, kind: "lucide" },
  upload: { Component: Upload, kind: "lucide" },
  usb: { Component: Usb, kind: "lucide" },
  user: { Component: User, kind: "lucide" },
  "user-check": { Component: UserCheck, kind: "lucide" },
  "user-cog": { Component: UserCog, kind: "lucide" },
  "user-minus": { Component: UserMinus, kind: "lucide" },
  "user-plus": { Component: UserPlus, kind: "lucide" },
  "user-x": { Component: UserX, kind: "lucide" },
  users: { Component: Users, kind: "lucide" },
  "users-round": { Component: UsersRound, kind: "lucide" },
  utensils: { Component: Utensils, kind: "lucide" },
  video: { Component: Video, kind: "lucide" },
  "volume-2": { Component: Volume2, kind: "lucide" },
  wallet: { Component: Wallet, kind: "lucide" },
  "wallet-cards": { Component: WalletCards, kind: "lucide" },
  warehouse: { Component: Warehouse, kind: "lucide" },
  "whole-word": { Component: WholeWord, kind: "lucide" },
  workflow: { Component: Workflow, kind: "lucide" },
  webhook: { Component: Webhook, kind: "lucide" },
  wrench: { Component: Wrench, kind: "lucide" },
  x: { Component: X, kind: "lucide" },
  zap: { Component: Zap, kind: "lucide" },
  "zoom-in": { Component: ZoomIn, kind: "lucide" },
  "zoom-out": { Component: ZoomOut, kind: "lucide" },
  "annotation-off": { Component: AnnotationOff, kind: "stirling" },
  api: { Component: Api, kind: "stirling" },
  automate: { Component: Automate, kind: "stirling" },
  cpu: { Component: Cpu, kind: "stirling" },
  editor: { Component: Editor, kind: "stirling" },
  "file-convert": { Component: FileConvert, kind: "stirling" },
  "file-doc-archive": { Component: FileDocArchive, kind: "stirling" },
  "file-doc-code": { Component: FileDocCode, kind: "stirling" },
  "file-doc-image": { Component: FileDocImage, kind: "stirling" },
  "file-doc-sheet": { Component: FileDocSheet, kind: "stirling" },
  "file-doc-text": { Component: FileDocText, kind: "stirling" },
  "file-html": { Component: FileHtml, kind: "stirling" },
  "file-lock-open": { Component: FileLockOpen, kind: "stirling" },
  "file-pdf": { Component: FilePdf, kind: "stirling" },
  "form-scan": { Component: FormScan, kind: "stirling" },
  ftp: { Component: Ftp, kind: "stirling" },
  "image-compare": { Component: ImageCompare, kind: "stirling" },
  "line-weight": { Component: LineWeight, kind: "stirling" },
  "lock-open-password": { Component: LockOpenPassword, kind: "stirling" },
  "lock-password": { Component: LockPassword, kind: "stirling" },
  "move-item-down": { Component: MoveItemDown, kind: "stirling" },
  "overlay-pages": { Component: OverlayPages, kind: "stirling" },
  password: { Component: Password, kind: "stirling" },
  polyline: { Component: Polyline, kind: "stirling" },
  "qr-code": { Component: QrCode, kind: "stirling" },
  redact: { Component: Redact, kind: "stirling" },
  "radio-checked": { Component: RadioChecked, kind: "stirling" },
  "remove-selection": { Component: RemoveSelection, kind: "stirling" },
  "replace-text": { Component: ReplaceText, kind: "stirling" },
  "select-all": { Component: SelectAll, kind: "stirling" },
  sftp: { Component: Sftp, kind: "stirling" },
  "single-page": { Component: SinglePage, kind: "stirling" },
  // Brand: they paint with their own fills and CSS classes, so <Icon> must not restroke them.
  "stirling-mark": { Component: StirlingMark, kind: "brand" },
  "stirling-mark-thinking": { Component: StirlingMarkThinking, kind: "brand" },
  "stirling-tile": { Component: StirlingTile, kind: "brand" },
  "universal-access": { Component: UniversalAccess, kind: "stirling" },
  "users-plus": { Component: UsersPlus, kind: "stirling" },
  watermark: { Component: Watermark, kind: "stirling" },
  apple: { Component: Apple, kind: "brand" },
  authentik: { Component: Authentik, kind: "brand" },
  box: { Component: Box, kind: "brand" },
  clamav: { Component: Clamav, kind: "brand" },
  cloudmersive: { Component: Cloudmersive, kind: "brand" },
  cloudmersiveadvanced: { Component: Cloudmersiveadvanced, kind: "brand" },
  cloudron: { Component: Cloudron, kind: "brand" },
  confluence: { Component: Confluence, kind: "brand" },
  consigno: { Component: Consigno, kind: "brand" },
  discord: { Component: Discord, kind: "brand" },
  dropbox: { Component: Dropbox, kind: "brand" },
  elastic: { Component: Elastic, kind: "brand" },
  github: { Component: Github, kind: "brand" },
  google: { Component: Google, kind: "brand" },
  googlechat: { Component: Googlechat, kind: "brand" },
  googledrive: { Component: Googledrive, kind: "brand" },
  jira: { Component: Jira, kind: "brand" },
  keycloak: { Component: Keycloak, kind: "brand" },
  linux: { Component: Linux, kind: "brand" },
  mailgun: { Component: Mailgun, kind: "brand" },
  microsoft: { Component: Microsoft, kind: "brand" },
  n8n: { Component: N8n, kind: "brand" },
  nextcloud: { Component: Nextcloud, kind: "brand" },
  onedrive: { Component: Onedrive, kind: "brand" },
  presidio: { Component: Presidio, kind: "brand" },
  purview: { Component: Purview, kind: "brand" },
  s3: { Component: S3, kind: "brand" },
  sendgrid: { Component: Sendgrid, kind: "brand" },
  sharepoint: { Component: Sharepoint, kind: "brand" },
  slack: { Component: Slack, kind: "brand" },
  splunk: { Component: Splunk, kind: "brand" },
  sumologic: { Component: Sumologic, kind: "brand" },
  teams: { Component: Teams, kind: "brand" },
  windows: { Component: Windows, kind: "brand" },
  zapier: { Component: Zapier, kind: "brand" },
} as const satisfies Record<string, IconEntry>;

export type IconName = keyof typeof ICONS;
