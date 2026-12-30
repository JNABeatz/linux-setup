import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const API_BASE = 'http://127.0.0.1:8714';
const PRESETS_PATH = GLib.build_filenamev([GLib.get_home_dir(), '.config', 'antelope-ctl', 'presets.json']);

function findLauncherPath() {
    const inPath = GLib.find_program_in_path('antelope-webui-launch');
    if (inPath)
        return inPath;
    const home = GLib.get_home_dir();
    const candidates = [
        GLib.build_filenamev([home, '.local', 'share', 'antelope-ctl', 'packaging', 'antelope-webui-launch']),
        GLib.build_filenamev([home, 'Antelope-Ctl', 'packaging', 'antelope-webui-launch']),
        GLib.build_filenamev([home, '.gemini', 'antigravity', 'scratch', 'Antelope-Ctl', 'packaging', 'antelope-webui-launch']),
    ];
    return candidates.find(p => GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE)) ?? null;
}

const SAMPLE_RATES = [
    [0, '32 kHz'],
    [1, '44.1 kHz'],
    [2, '48 kHz'],
    [3, '88.2 kHz'],
    [4, '96 kHz'],
    [5, '176.4 kHz'],
    [6, '192 kHz'],
];

const CLOCK_SOURCES = [
    [0, 'Internal'],
    [1, 'S/PDIF'],
    [2, 'USB'],
];

const GAIN_RANGES = {
    mic: [0, 65],
    line: [-6, 20],
    hiz: [0, 45],
};

const DEFAULT_PRESETS = [
    {
        name: 'Grabación',
        buses: {
            0: {level: 48, mute: false, dim: false},
            1: {level: 18, mute: false, dim: false},
            2: {level: 24, mute: false, dim: false},
        },
    },
    {
        name: 'Mezcla',
        buses: {
            0: {level: 18, mute: false, dim: false},
            1: {level: 36, mute: false, dim: false},
            2: {level: 96, mute: true, dim: false},
        },
    },
    {
        name: 'Cascos',
        buses: {
            0: {mute: true},
            1: {level: 18, mute: false, dim: false},
            2: {level: 24, mute: false, dim: false},
        },
    },
    {
        name: 'Silencio',
        buses: {
            0: {mute: true},
            1: {mute: true},
            2: {mute: true},
        },
    },
];

function formatBusDb(raw) {
    const v = Math.max(0, Math.min(96, Math.round(raw)));
    if (v >= 96)
        return '-∞ dB';
    if (v === 0)
        return '0 dB';
    return `-${v} dB`;
}

function formatMixDb(raw) {
    const v = Math.max(0, Math.min(90, Math.round(raw)));
    if (v >= 90)
        return '-∞';
    if (v === 0)
        return '0 dB';
    return `-${v}`;
}

function formatGainDb(db) {
    const v = Math.round(db);
    return v > 0 ? `+${v} dB` : `${v} dB`;
}

function modeKey(mode) {
    return String(mode ?? 'mic').toLowerCase();
}

function meterFraction(raw) {
    if (!Number.isFinite(raw) || raw >= 72)
        return 0;
    return Math.max(0, Math.min(1, (72 - raw) / 72));
}

function meterClass(raw) {
    if (!Number.isFinite(raw) || raw > 12)
        return 'antelope-meter-fill-ok';
    if (raw > 3)
        return 'antelope-meter-fill-warn';
    return 'antelope-meter-fill-hot';
}

function shortRouteLabel(label, ch) {
    if (!label)
        return `Ch ${ch + 1}`;
    return String(label)
        .replace(/^COMPUTER PLAY\s*/i, 'Play ')
        .replace(/^PREAMP\s*/i, 'Pre ')
        .replace(/^EMUMIC\s*/i, 'Emu ')
        .replace(/^OSCILLATOR\s*/i, 'Osc ');
}

function loadPresets() {
    try {
        const [ok, bytes] = GLib.file_get_contents(PRESETS_PATH);
        if (ok && bytes) {
            const data = JSON.parse(new TextDecoder().decode(bytes));
            if (Array.isArray(data) && data.length > 0)
                return data;
        }
    } catch {
        // Fall through to defaults.
    }
    return DEFAULT_PRESETS;
}

function savePresets(presets) {
    try {
        const dir = GLib.path_get_dirname(PRESETS_PATH);
        GLib.mkdir_with_parents(dir, 0o755);
        GLib.file_set_contents(PRESETS_PATH, JSON.stringify(presets, null, 2));
    } catch (err) {
        logError(err, 'Failed to save Antelope presets');
    }
}

const AntelopeIndicator = GObject.registerClass(
class AntelopeIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Antelope Control');

        this._extension = extension;
        this._session = new Soup.Session({timeout: 2});
        this._cancellable = new Gio.Cancellable();
        this._syncing = false;
        this._pollId = 0;
        this._meterPollId = 0;
        this._hintTimerId = 0;
        this._hintText = null;
        this._refreshAfterCmdId = 0;
        this._debounceIds = new Map();
        this._serviceUp = false;
        this._lastState = null;

        this._busWidgets = new Map();
        this._chWidgets = new Map();
        this._srButtons = new Map();
        this._clkButtons = new Map();
        this._mixRows = [];
        this._activeMix = 0;
        this._mixPage = 0; // 0 = 1-8, 1 = 9-16
        this._mixerData = null;
        this._routeLabels = [];
        this._presets = loadPresets();

        const box = new St.BoxLayout({
            style_class: 'antelope-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const iconFile = Gio.File.new_for_path(`${extension.path}/icons/antelope-symbolic.svg`);
        this._panelIcon = new St.Icon({
            gicon: new Gio.FileIcon({file: iconFile}),
            style_class: 'system-status-icon antelope-panel-icon-off',
            icon_size: 16,
        });
        this._phantomDot = new St.Widget({
            style_class: 'antelope-phantom-dot',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._panelLabel = new St.Label({
            text: 'Zen',
            style_class: 'antelope-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._panelIcon);
        box.add_child(this._phantomDot);
        box.add_child(this._panelLabel);
        this.add_child(box);

        this._buildMenu();

        this._pressId = this.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_MIDDLE) {
                const mon = this._lastState?.buses?.find(b => b.bus === 0);
                if (mon && this._lastState?.online)
                    this._post('/api/bus-toggle', {bus: 0, param: 'mute', on: !mon.mute});
                else
                    this._refreshState();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._scrollId = this.connect('scroll-event', (_actor, event) => {
            if (!this._lastState?.online)
                return Clutter.EVENT_PROPAGATE;
            const dir = event.get_scroll_direction();
            let step = 0;
            if (dir === Clutter.ScrollDirection.UP) {
                step = -2; // lower attenuation = louder
            } else if (dir === Clutter.ScrollDirection.DOWN) {
                step = 2;
            } else if (dir === Clutter.ScrollDirection.SMOOTH) {
                const [, dy] = event.get_scroll_delta();
                if (Math.abs(dy) < 0.05)
                    return Clutter.EVENT_STOP;
                step = dy < 0 ? -2 : 2;
            } else {
                return Clutter.EVENT_PROPAGATE;
            }

            const hasShift = (event.get_state() & Clutter.ModifierType.SHIFT_MASK) !== 0;
            const busId = hasShift ? 1 : 0; // Shift+scroll -> HP1, scroll -> Monitor
            const bus = this._lastState.buses?.find(b => b.bus === busId);
            if (!bus)
                return Clutter.EVENT_STOP;
            const next = Math.max(0, Math.min(96, Math.round(bus.level + step)));
            if (next === bus.level)
                return Clutter.EVENT_STOP;
            bus.level = next;
            if (busId === 0)
                this._updatePanelHeader(this._lastState);
            else
                this._showHint(`Headphone 1: ${formatBusDb(next)}`);
            const w = this._busWidgets.get(busId);
            if (w) {
                this._syncing = true;
                try {
                    w.slider.value = (96 - next) / 96;
                    w.valueLabel.text = formatBusDb(next);
                } finally {
                    this._syncing = false;
                }
            }
            this._debounced(`bus-${busId}`, 70, () => {
                this._post('/api/bus', {bus: busId, level: next}, false);
            });
            return Clutter.EVENT_STOP;
        });

        this._openId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            this._setFastMeterPolling(isOpen);
            if (isOpen) {
                this._refreshState();
                this._refreshMixerAndRouting();
            }
        });

        this._refreshState();
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            if (!this.menu.isOpen)
                this._refreshState();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _setFastMeterPolling(active) {
        if (this._meterPollId) {
            GLib.Source.remove(this._meterPollId);
            this._meterPollId = 0;
        }
        if (active) {
            this._meterPollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
                this._refreshState();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _showHint(text, ms = 2200) {
        this._hintText = text;
        this._subtitleLabel.style_class = 'antelope-subtitle-warn';
        this._subtitleLabel.text = text;
        if (this._hintTimerId)
            GLib.Source.remove(this._hintTimerId);
        this._hintTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._hintTimerId = 0;
            this._hintText = null;
            this._subtitleLabel.style_class = 'antelope-subtitle';
            if (this._lastState)
                this._updateSubtitle(this._lastState);
            return GLib.SOURCE_REMOVE;
        });
    }

    _buildMenu() {
        const subItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        this._subtitleLabel = new St.Label({
            text: 'Conectando con antelope-ctl...',
            style_class: 'antelope-subtitle',
        });
        subItem.add_child(this._subtitleLabel);
        this.menu.addMenuItem(subItem);

        // Presets row
        this._addSectionTitle('PRESETS');
        const presetItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        this._presetRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        presetItem.add_child(this._presetRow);
        this.menu.addMenuItem(presetItem);
        this._rebuildPresets();

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._addSectionTitle('SALIDAS');
        for (const [busId, label] of [[0, 'Monitor'], [1, 'Headphone 1'], [2, 'Headphone 2']])
            this._addBusStrip(busId, label);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._addSectionTitle('PREVIOS  (Ctrl + clic para +48V)');
        for (const [chId, label] of [[0, 'Preamp 1'], [1, 'Preamp 2']])
            this._addChannelStrip(chId, label);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Virtual mixer submenu (Mix 1 / Mix 2)
        this._buildMixerSubmenu();

        // Clock submenu
        const clockMenu = new PopupMenu.PopupSubMenuMenuItem('Reloj y frecuencia');
        const srTitle = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        srTitle.add_child(new St.Label({text: 'FRECUENCIA DE MUESTREO', style_class: 'antelope-section-title'}));
        clockMenu.menu.addMenuItem(srTitle);

        const srItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const srRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        for (const [idx, label] of SAMPLE_RATES.slice(0, 4)) {
            const btn = this._makePill(label, () => this._post('/api/sample-rate', {value: idx}));
            this._srButtons.set(idx, btn);
            srRow.add_child(btn);
        }
        srItem.add_child(srRow);
        clockMenu.menu.addMenuItem(srItem);

        const srItem2 = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const srRow2 = new St.BoxLayout({style_class: 'antelope-btn-row'});
        for (const [idx, label] of SAMPLE_RATES.slice(4)) {
            const btn = this._makePill(label, () => this._post('/api/sample-rate', {value: idx}));
            this._srButtons.set(idx, btn);
            srRow2.add_child(btn);
        }
        srItem2.add_child(srRow2);
        clockMenu.menu.addMenuItem(srItem2);

        const clkTitle = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        clkTitle.add_child(new St.Label({text: 'FUENTE DE RELOJ', style_class: 'antelope-section-title'}));
        clockMenu.menu.addMenuItem(clkTitle);

        const clkItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const clkRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        for (const [idx, label] of CLOCK_SOURCES) {
            const btn = this._makePill(label, () => this._post('/api/clock-source', {value: idx}));
            this._clkButtons.set(idx, btn);
            clkRow.add_child(btn);
        }
        clkItem.add_child(clkRow);
        clockMenu.menu.addMenuItem(clkItem);
        this.menu.addMenuItem(clockMenu);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this.menu.addAction('Actualizar estado', () => {
            this._refreshState();
            this._refreshMixerAndRouting();
        });
        this.menu.addAction('Abrir panel completo (WebUI)', () => this._openWebUi());
        this._serviceItem = this.menu.addAction('Iniciar servicio antelope-webui', () => this._toggleService());
    }

    _buildMixerSubmenu() {
        this._mixerSubMenu = new PopupMenu.PopupSubMenuMenuItem('Mezclador (Mix 1 / Mix 2)');

        const ctrlItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const ctrlRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        this._mix1Btn = this._makePill('Mix 1', () => {
            this._activeMix = 0;
            this._updateMixerUi();
        });
        this._mix2Btn = this._makePill('Mix 2', () => {
            this._activeMix = 1;
            this._updateMixerUi();
        });
        this._page1Btn = this._makePill('1–8', () => {
            this._mixPage = 0;
            this._updateMixerUi();
        });
        this._page2Btn = this._makePill('9–16', () => {
            this._mixPage = 1;
            this._updateMixerUi();
        });
        ctrlRow.add_child(this._mix1Btn);
        ctrlRow.add_child(this._mix2Btn);
        ctrlRow.add_child(this._page1Btn);
        ctrlRow.add_child(this._page2Btn);
        ctrlItem.add_child(ctrlRow);
        this._mixerSubMenu.menu.addMenuItem(ctrlItem);

        for (let i = 0; i < 8; i++) {
            const slotIdx = i;
            const rowItem = new PopupMenu.PopupBaseMenuItem({activate: false});
            const row = new St.BoxLayout({
                style_class: 'antelope-mix-row',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const label = new St.Label({
                text: `Ch ${i + 1}`,
                style_class: 'antelope-mix-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const slider = new Slider(0);
            slider.x_expand = true;
            const valLabel = new St.Label({
                text: '-∞',
                style_class: 'antelope-mix-val',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const muteBtn = this._makePill('M', () => {
                const ch = this._mixPage * 8 + slotIdx;
                const cur = this._getMixerStrip(this._activeMix, ch);
                if (!cur)
                    return;
                const next = !cur.mute;
                cur.mute = next;
                this._updateMixerUi();
                this._post('/api/mix', {mix: this._activeMix, channel: ch, mute: next}, false);
            }, true);
            const soloBtn = this._makePill('S', () => {
                const ch = this._mixPage * 8 + slotIdx;
                const cur = this._getMixerStrip(this._activeMix, ch);
                if (!cur)
                    return;
                const next = !cur.solo;
                cur.solo = next;
                this._updateMixerUi();
                this._post('/api/mix', {mix: this._activeMix, channel: ch, solo: next}, false);
            }, true);

            slider.connect('notify::value', () => {
                const ch = this._mixPage * 8 + slotIdx;
                const fader = Math.max(0, Math.min(90, Math.round((1 - slider.value) * 90)));
                valLabel.text = formatMixDb(fader);
                if (this._syncing)
                    return;
                const cur = this._getMixerStrip(this._activeMix, ch);
                if (cur)
                    cur.fader = fader;
                const m = this._activeMix;
                this._debounced(`mix-${m}-${ch}`, 90, () => {
                    this._post('/api/mix', {mix: m, channel: ch, fader}, false);
                });
            });

            row.add_child(label);
            row.add_child(slider);
            row.add_child(valLabel);
            row.add_child(muteBtn);
            row.add_child(soloBtn);
            rowItem.add_child(row);
            this._mixerSubMenu.menu.addMenuItem(rowItem);
            this._mixRows.push({label, slider, valLabel, muteBtn, soloBtn});
        }

        this.menu.addMenuItem(this._mixerSubMenu);
    }

    _rebuildPresets() {
        this._presetRow.destroy_all_children();
        for (const preset of this._presets.slice(0, 5)) {
            this._presetRow.add_child(this._makePill(preset.name, () => this._applyPreset(preset)));
        }
        const saveBtn = this._makePill('+', () => this._saveCurrentAsPreset(), true);
        saveBtn.accessible_name = 'Guardar preset actual';
        this._presetRow.add_child(saveBtn);
    }

    _applyPreset(preset) {
        if (!this._lastState?.online) {
            this._showHint('Zen Go desconectada');
            return;
        }
        const buses = preset.buses ?? {};
        for (const [idStr, cfg] of Object.entries(buses)) {
            const busId = Number(idStr);
            if (!Number.isFinite(busId))
                continue;
            if (cfg.level !== undefined)
                this._post('/api/bus', {bus: busId, level: Math.max(0, Math.min(96, Number(cfg.level)))}, false);
            if (cfg.mute !== undefined)
                this._post('/api/bus-toggle', {bus: busId, param: 'mute', on: Boolean(cfg.mute)}, false);
            if (cfg.dim !== undefined)
                this._post('/api/bus-toggle', {bus: busId, param: 'dim', on: Boolean(cfg.dim)}, false);
        }
        const channels = preset.channels ?? {};
        for (const [chStr, cfg] of Object.entries(channels)) {
            const chId = Number(chStr);
            if (!Number.isFinite(chId))
                continue;
            if (cfg.mode)
                this._post('/api/mode', {channel: chId, mode: modeKey(cfg.mode)}, false);
            if (cfg.gain !== undefined)
                this._post('/api/gain', {channel: chId, db: Number(cfg.gain)}, false);
            // Safety: presets never turn +48V ON automatically.
            if (cfg.phantom === false)
                this._post('/api/toggle', {channel: chId, param: 'phantom', on: false}, false);
        }
        this._showHint(`Preset aplicado: ${preset.name}`, 1800);
        this._scheduleRefresh(260);
    }

    _saveCurrentAsPreset() {
        if (!this._lastState?.online)
            return;
        const customNum = this._presets.filter(p => String(p.name).startsWith('P')).length + 1;
        const buses = {};
        for (const b of this._lastState.buses ?? [])
            buses[b.bus] = {level: b.level, mute: Boolean(b.mute), dim: Boolean(b.dim)};
        const channels = {};
        for (const ch of this._lastState.channels ?? [])
            channels[ch.ch] = {mode: modeKey(ch.mode), gain: ch.gain};
        const next = {name: `P${customNum}`, buses, channels};
        this._presets = [...this._presets.slice(0, 4), next];
        savePresets(this._presets);
        this._rebuildPresets();
        this._showHint(`Guardado como "${next.name}" (${PRESETS_PATH})`, 2800);
    }

    _addSectionTitle(text) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        item.add_child(new St.Label({text, style_class: 'antelope-section-title'}));
        this.menu.addMenuItem(item);
    }

    _makePill(label, onClick, small = false) {
        const btn = new St.Button({
            label,
            style_class: small ? 'antelope-pill-btn antelope-pill-small' : 'antelope-pill-btn',
            can_focus: true,
        });
        btn.connect('clicked', onClick);
        return btn;
    }

    _setPillClass(btn, activeClass, active, extraDisabled = false, small = false) {
        const classes = ['antelope-pill-btn'];
        if (small)
            classes.push('antelope-pill-small');
        if (active && activeClass)
            classes.push(activeClass);
        if (extraDisabled)
            classes.push('antelope-pill-disabled');
        btn.style_class = classes.join(' ');
        btn.reactive = !extraDisabled;
    }

    _makeMeterBar() {
        const track = new St.Widget({
            style_class: 'antelope-meter-track',
            x_expand: true,
        });
        const fill = new St.Widget({
            style_class: 'antelope-meter-fill-ok',
            width: 0,
        });
        track.add_child(fill);
        return {track, fill};
    }

    _updateMeterBar(bar, raw) {
        const frac = meterFraction(raw);
        const tw = bar.track.width > 10 ? bar.track.width : 240;
        bar.fill.width = Math.round(frac * tw);
        bar.fill.style_class = meterClass(raw);
    }

    _addBusStrip(busId, label) {
        const headerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const headerRow = new St.BoxLayout({style_class: 'antelope-strip-header', x_expand: true});
        const nameLabel = new St.Label({text: label, style_class: 'antelope-strip-name', x_expand: true});
        const valueLabel = new St.Label({text: '—', style_class: 'antelope-strip-value'});
        headerRow.add_child(nameLabel);
        headerRow.add_child(valueLabel);
        headerItem.add_child(headerRow);
        this.menu.addMenuItem(headerItem);

        const sliderItem = new PopupMenu.PopupBaseMenuItem({activate: false});
        const sliderRow = new St.BoxLayout({
            style_class: 'antelope-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: busId === 0 ? 'audio-speakers-symbolic' : 'audio-headphones-symbolic',
            style_class: 'popup-menu-icon',
            icon_size: 16,
        });
        const slider = new Slider(0.5);
        slider.x_expand = true;
        const muteBtn = this._makePill('Mute', () => {
            const cur = this._busWidgets.get(busId)?.mute ?? false;
            this._post('/api/bus-toggle', {bus: busId, param: 'mute', on: !cur});
        });
        const dimBtn = this._makePill('Dim', () => {
            const cur = this._busWidgets.get(busId)?.dim ?? false;
            this._post('/api/bus-toggle', {bus: busId, param: 'dim', on: !cur});
        });

        slider.connect('notify::value', () => {
            const atten = Math.max(0, Math.min(96, Math.round((1 - slider.value) * 96)));
            valueLabel.text = formatBusDb(atten);
            if (this._syncing)
                return;
            this._debounced(`bus-${busId}`, 90, () => {
                this._post('/api/bus', {bus: busId, level: atten}, false);
            });
        });

        sliderRow.add_child(icon);
        sliderRow.add_child(slider);
        sliderRow.add_child(muteBtn);
        sliderRow.add_child(dimBtn);
        sliderItem.add_child(sliderRow);
        this.menu.addMenuItem(sliderItem);

        // Stereo L/R output meter
        const meterItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const meterCol = new St.BoxLayout({vertical: true, style_class: 'antelope-meter-col', x_expand: true});
        const meterL = this._makeMeterBar();
        const meterR = this._makeMeterBar();
        meterCol.add_child(meterL.track);
        meterCol.add_child(meterR.track);
        meterItem.add_child(meterCol);
        this.menu.addMenuItem(meterItem);

        this._busWidgets.set(busId, {slider, valueLabel, muteBtn, dimBtn, meterL, meterR, mute: false, dim: false});
    }

    _addChannelStrip(chId, label) {
        const headerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const headerRow = new St.BoxLayout({style_class: 'antelope-strip-header', x_expand: true});
        const nameLabel = new St.Label({text: label, style_class: 'antelope-strip-name', x_expand: true});
        const valueLabel = new St.Label({text: '—', style_class: 'antelope-strip-value'});
        headerRow.add_child(nameLabel);
        headerRow.add_child(valueLabel);
        headerItem.add_child(headerRow);
        this.menu.addMenuItem(headerItem);

        const sliderItem = new PopupMenu.PopupBaseMenuItem({activate: false});
        const sliderRow = new St.BoxLayout({
            style_class: 'antelope-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: 'audio-input-microphone-symbolic',
            style_class: 'popup-menu-icon',
            icon_size: 16,
        });
        const slider = new Slider(0);
        slider.x_expand = true;
        sliderRow.add_child(icon);
        sliderRow.add_child(slider);
        sliderItem.add_child(sliderRow);
        this.menu.addMenuItem(sliderItem);

        // Input mono meter
        const meterItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const meterCol = new St.BoxLayout({vertical: true, style_class: 'antelope-meter-col', x_expand: true});
        const meter = this._makeMeterBar();
        meterCol.add_child(meter.track);
        meterItem.add_child(meterCol);
        this.menu.addMenuItem(meterItem);

        const btnItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const btnRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        const modeBtns = new Map();
        for (const [key, mlabel] of [['mic', 'Mic'], ['line', 'Line'], ['hiz', 'HiZ']]) {
            const btn = this._makePill(mlabel, () => {
                this._post('/api/mode', {channel: chId, mode: key});
            });
            modeBtns.set(key, btn);
            btnRow.add_child(btn);
        }
        const phantomBtn = this._makePill('48V', () => {
            const w = this._chWidgets.get(chId);
            if (!w || w.mode !== 'mic')
                return;
            if (!w.phantom) {
                const [, , mods] = global.get_pointer();
                const hasCtrl = (mods & Clutter.ModifierType.CONTROL_MASK) !== 0;
                if (!hasCtrl) {
                    this._showHint('Mantén Ctrl + clic para activar +48V', 2400);
                    return;
                }
            }
            this._post('/api/toggle', {channel: chId, param: 'phantom', on: !w.phantom});
        });
        const phaseBtn = this._makePill('Ø', () => {
            const w = this._chWidgets.get(chId);
            if (!w)
                return;
            this._post('/api/toggle', {channel: chId, param: 'phase_invert', on: !w.phase});
        });
        btnRow.add_child(phantomBtn);
        btnRow.add_child(phaseBtn);
        btnItem.add_child(btnRow);
        this.menu.addMenuItem(btnItem);

        slider.connect('notify::value', () => {
            const w = this._chWidgets.get(chId);
            const [lo, hi] = GAIN_RANGES[w?.mode ?? 'mic'] ?? GAIN_RANGES.mic;
            const db = Math.max(lo, Math.min(hi, Math.round(lo + slider.value * (hi - lo))));
            valueLabel.text = formatGainDb(db);
            if (this._syncing)
                return;
            this._debounced(`gain-${chId}`, 90, () => {
                this._post('/api/gain', {channel: chId, db}, false);
            });
        });

        this._chWidgets.set(chId, {
            slider, valueLabel, modeBtns, phantomBtn, phaseBtn, meter,
            mode: 'mic', phantom: false, phase: false,
        });
    }

    _debounced(key, ms, fn) {
        const old = this._debounceIds.get(key);
        if (old)
            GLib.Source.remove(old);
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._debounceIds.delete(key);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        this._debounceIds.set(key, id);
    }

    _scheduleRefresh(ms = 180) {
        if (this._refreshAfterCmdId)
            GLib.Source.remove(this._refreshAfterCmdId);
        this._refreshAfterCmdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._refreshAfterCmdId = 0;
            this._refreshState();
            return GLib.SOURCE_REMOVE;
        });
    }

    _getJson(path, cb) {
        const msg = Soup.Message.new('GET', `${API_BASE}${path}`);
        this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (sess, res) => {
            try {
                const bytes = sess.send_and_read_finish(res);
                if (msg.status_code !== 200) {
                    cb(null, msg.status_code);
                    return;
                }
                cb(JSON.parse(new TextDecoder().decode(bytes.get_data())), 200);
            } catch (err) {
                if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    cb(null, 0);
            }
        });
    }

    _refreshState() {
        this._getJson('/api/state', (state, code) => {
            if (!state) {
                this._setOffline(false, code ? `HTTP ${code}` : 'Servicio antelope-webui detenido');
                return;
            }
            this._serviceUp = true;
            this._serviceItem.label.text = 'Detener servicio antelope-webui';
            this._applyState(state);
        });
    }

    _refreshMixerAndRouting() {
        this._getJson('/api/mixer', data => {
            if (data) {
                this._mixerData = data;
                this._updateMixerUi();
            }
        });
        this._getJson('/api/routing', data => {
            const list = data?.current?.['6'];
            if (Array.isArray(list)) {
                this._routeLabels = list.map((item, i) => shortRouteLabel(item?.label, i));
                this._updateMixerUi();
            }
        });
    }

    _getMixerStrip(mix, ch) {
        const arr = this._mixerData?.current?.[String(mix)];
        return Array.isArray(arr) ? arr[ch] ?? null : null;
    }

    _updateMixerUi() {
        this._setPillClass(this._mix1Btn, 'antelope-pill-active', this._activeMix === 0);
        this._setPillClass(this._mix2Btn, 'antelope-pill-active', this._activeMix === 1);
        this._setPillClass(this._page1Btn, 'antelope-pill-active', this._mixPage === 0);
        this._setPillClass(this._page2Btn, 'antelope-pill-active', this._mixPage === 1);

        this._syncing = true;
        try {
            for (let i = 0; i < this._mixRows.length; i++) {
                const ch = this._mixPage * 8 + i;
                const row = this._mixRows[i];
                const strip = this._getMixerStrip(this._activeMix, ch);
                row.label.text = this._routeLabels[ch] ?? `Ch ${ch + 1}`;
                if (!strip) {
                    row.valLabel.text = '—';
                    row.slider.value = 0;
                    this._setPillClass(row.muteBtn, 'antelope-pill-mute', false, true, true);
                    this._setPillClass(row.soloBtn, 'antelope-pill-solo', false, true, true);
                    continue;
                }
                if (!this._debounceIds.has(`mix-${this._activeMix}-${ch}`)) {
                    const fader = Math.max(0, Math.min(90, Number(strip.fader) || 0));
                    row.slider.value = (90 - fader) / 90;
                    row.valLabel.text = formatMixDb(fader);
                }
                this._setPillClass(row.muteBtn, 'antelope-pill-mute', Boolean(strip.mute), false, true);
                this._setPillClass(row.soloBtn, 'antelope-pill-solo', Boolean(strip.solo), false, true);
            }
        } finally {
            this._syncing = false;
        }
    }

    _post(path, payload, refreshSoon = true) {
        const msg = Soup.Message.new('POST', `${API_BASE}${path}`);
        const body = new TextEncoder().encode(JSON.stringify(payload));
        msg.set_request_body_from_bytes('application/json', new GLib.Bytes(body));
        this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (sess, res) => {
            try {
                sess.send_and_read_finish(res);
                if (refreshSoon)
                    this._scheduleRefresh(180);
            } catch (err) {
                if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    this._setOffline(false, 'Sin conexión con antelope-webui');
            }
        });
    }

    _setOffline(serviceUp, message) {
        this._serviceUp = serviceUp;
        this._lastState = null;
        this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-off';
        this._phantomDot.visible = false;
        this._panelLabel.text = 'OFF';
        if (!this._hintText) {
            this._subtitleLabel.style_class = 'antelope-subtitle';
            this._subtitleLabel.text = message;
        }
        this._serviceItem.label.text = serviceUp
            ? 'Detener servicio antelope-webui'
            : 'Iniciar servicio antelope-webui';
    }

    _updateSubtitle(state) {
        if (this._hintText)
            return;
        const srMap = new Map(SAMPLE_RATES);
        const clkMap = new Map(CLOCK_SOURCES);
        const srText = srMap.get(state.sample_rate_idx) ?? `#${state.sample_rate_idx}`;
        const clkText = clkMap.get(state.clock_source_idx) ?? `#${state.clock_source_idx}`;
        this._subtitleLabel.style_class = 'antelope-subtitle';
        this._subtitleLabel.text = `Zen Go Synergy Core · ${srText} · ${clkText}`;
    }

    _updatePanelHeader(state) {
        const anyPhantom = (state.channels ?? []).some(ch => Boolean(ch.phantom));
        this._phantomDot.visible = anyPhantom;

        const mon = state.buses?.find(b => b.bus === 0);
        if (mon) {
            if (mon.mute) {
                this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-mute';
                this._panelLabel.text = 'MUTE';
            } else if (mon.dim) {
                this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-dim';
                this._panelLabel.text = `DIM ${formatBusDb(mon.level).replace(' dB', '')}`;
            } else {
                this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-on';
                this._panelLabel.text = formatBusDb(mon.level);
            }
        }
    }

    _applyState(state) {
        this._lastState = state;
        if (!state.online) {
            this._setOffline(true, 'Zen Go desconectada');
            return;
        }

        this._updateSubtitle(state);
        this._updatePanelHeader(state);

        this._syncing = true;
        try {
            const outMeters = state.output_meters?.outputs ?? [];
            for (const b of state.buses ?? []) {
                const w = this._busWidgets.get(b.bus);
                if (!w)
                    continue;
                w.mute = Boolean(b.mute);
                w.dim = Boolean(b.dim);
                if (!this._debounceIds.has(`bus-${b.bus}`)) {
                    const level = Math.max(0, Math.min(96, Number(b.level) || 0));
                    w.slider.value = (96 - level) / 96;
                    w.valueLabel.text = formatBusDb(level);
                }
                this._setPillClass(w.muteBtn, 'antelope-pill-mute', w.mute);
                this._setPillClass(w.dimBtn, 'antelope-pill-dim', w.dim);

                const om = outMeters.find(o => o.bus === b.bus);
                if (om?.lanes) {
                    this._updateMeterBar(w.meterL, om.lanes[0]?.raw ?? 96);
                    this._updateMeterBar(w.meterR, om.lanes[1]?.raw ?? 96);
                }
            }

            const inMeters = state.input_meters ?? [];
            for (const ch of state.channels ?? []) {
                const w = this._chWidgets.get(ch.ch);
                if (!w)
                    continue;
                w.mode = modeKey(ch.mode);
                w.phantom = Boolean(ch.phantom);
                w.phase = Boolean(ch.phase_invert);
                const [lo, hi] = GAIN_RANGES[w.mode] ?? GAIN_RANGES.mic;
                if (!this._debounceIds.has(`gain-${ch.ch}`)) {
                    const db = Math.max(lo, Math.min(hi, Number(ch.gain) || 0));
                    w.slider.value = (db - lo) / (hi - lo);
                    w.valueLabel.text = formatGainDb(db);
                }
                for (const [mkey, btn] of w.modeBtns)
                    this._setPillClass(btn, 'antelope-pill-active', mkey === w.mode);
                this._setPillClass(w.phantomBtn, 'antelope-pill-phantom', w.phantom, w.mode !== 'mic');
                this._setPillClass(w.phaseBtn, 'antelope-pill-phase', w.phase);

                const im = inMeters[ch.ch];
                if (im)
                    this._updateMeterBar(w.meter, im.raw ?? 96);
            }

            for (const [idx, btn] of this._srButtons)
                this._setPillClass(btn, 'antelope-pill-active', idx === state.sample_rate_idx);
            for (const [idx, btn] of this._clkButtons)
                this._setPillClass(btn, 'antelope-pill-active', idx === state.clock_source_idx);
        } finally {
            this._syncing = false;
        }
    }

    _openWebUi() {
        try {
            const launcher = findLauncherPath();
            if (this._serviceUp)
                Gio.AppInfo.launch_default_for_uri(API_BASE, null);
            else if (launcher)
                Gio.Subprocess.new([launcher], Gio.SubprocessFlags.NONE);
            else
                Gio.AppInfo.launch_default_for_uri(API_BASE, null);
        } catch (err) {
            logError(err, 'Failed to open Antelope WebUI');
        }
    }

    _toggleService() {
        const action = this._serviceUp ? 'stop' : 'start';
        try {
            const proc = Gio.Subprocess.new(
                ['systemctl', '--user', action, 'antelope-webui'],
                Gio.SubprocessFlags.NONE
            );
            proc.wait_async(this._cancellable, () => {
                this._scheduleRefresh(action === 'start' ? 1200 : 300);
            });
        } catch (err) {
            logError(err, 'Failed to toggle antelope-webui service');
        }
    }

    destroy() {
        for (const id of this._debounceIds.values())
            GLib.Source.remove(id);
        this._debounceIds.clear();
        if (this._hintTimerId) {
            GLib.Source.remove(this._hintTimerId);
            this._hintTimerId = 0;
        }
        if (this._refreshAfterCmdId) {
            GLib.Source.remove(this._refreshAfterCmdId);
            this._refreshAfterCmdId = 0;
        }
        if (this._meterPollId) {
            GLib.Source.remove(this._meterPollId);
            this._meterPollId = 0;
        }
        if (this._pollId) {
            GLib.Source.remove(this._pollId);
            this._pollId = 0;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._session) {
            this._session.abort();
            this._session = null;
        }
        if (this._pressId) {
            this.disconnect(this._pressId);
            this._pressId = 0;
        }
        if (this._scrollId) {
            this.disconnect(this._scrollId);
            this._scrollId = 0;
        }
        if (this._openId) {
            this.menu.disconnect(this._openId);
            this._openId = 0;
        }
        super.destroy();
    }
});

export default class AntelopeControlExtension extends Extension {
    _placeLeftOfWiz() {
        if (this._repositioning || !this._indicator)
            return;
        const rightBox = Main.panel._rightBox;
        const wiz = Main.panel.statusArea['wiz-control@jnabeatz.local'];
        const antContainer = this._indicator.container;
        const wizContainer = wiz?.container;
        if (!rightBox || !antContainer || !wizContainer)
            return;
        if (antContainer.get_parent() !== rightBox || wizContainer.get_parent() !== rightBox)
            return;
        const children = rightBox.get_children();
        const antIdx = children.indexOf(antContainer);
        const wizIdx = children.indexOf(wizContainer);
        if (antIdx === -1 || wizIdx === -1 || antIdx === wizIdx - 1)
            return;
        this._repositioning = true;
        try {
            rightBox.set_child_below_sibling(antContainer, wizContainer);
        } finally {
            this._repositioning = false;
        }
    }

    enable() {
        this._repositioning = false;
        this._indicator = new AntelopeIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
        this._placeLeftOfWiz();
        this._childAddedId = Main.panel._rightBox.connect('child-added', () => {
            this._placeLeftOfWiz();
        });
    }

    disable() {
        if (this._childAddedId) {
            Main.panel._rightBox.disconnect(this._childAddedId);
            this._childAddedId = 0;
        }
        this._indicator?.destroy();
        this._indicator = null;
    }
}
