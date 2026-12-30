/**
 * dsh-save-money — Loader Config schema (schemastery).
 *
 * Every runtime setting is declared volatile: a profile-patch edit updates the
 * existing plugin instance's stable references in place (config.<field>.get())
 * and emits loader/volatile-update, instead of remounting the plugin. This
 * keeps timers, HTTP routes and in-memory pause/end-window state alive while
 * settings change.
 *
 * Defaults mirror CONFIG_DEFAULTS in src/config.ts; tests assert they stay in
 * sync. This module is copied to plugin/schema.js and re-exported by
 * plugin/index.js, so it stays self-contained (only the schemastery import).
 */
import Schema from '@deepseek-ai/schemastery';
export const Config = Schema.object({
    enabled: Schema.boolean().default(false).volatile(),
    timezone: Schema.string().default('Asia/Shanghai').volatile(),
    warnMinutes: Schema.number().default(5).volatile(),
    windows: Schema.array(Schema.object({
        pauseAt: Schema.string(),
        resumeAt: Schema.string(),
        days: Schema.array(Schema.number()),
        timezone: Schema.string(),
    })).default([]).volatile(),
    reconcileOnStart: Schema.boolean().default(true).volatile(),
    lang: Schema.union(['auto', 'zh', 'zh-TW', 'en', 'de', 'fr', 'es', 'it', 'pt', 'ja', 'ko']).default('auto').volatile(),
    showBalance: Schema.boolean().default(false).volatile(),
    modelApply: Schema.object({
        'official-flash': Schema.boolean().default(true),
        'official-pro': Schema.boolean().default(true),
        'official-vision': Schema.boolean().default(true),
        'other-flash': Schema.boolean().default(false),
        'other-pro': Schema.boolean().default(false),
        'other-vision': Schema.boolean().default(false),
    }).default({}).volatile(),
    activeDays: Schema.array(Schema.number()).default([1, 2, 3, 4, 5]).volatile(),
    holidayCalendar: Schema.union(['none', 'CN']).default('CN').volatile(),
    customHolidays: Schema.array(Schema.string()).default([]).volatile(),
    customWorkdays: Schema.array(Schema.string()).default([]).volatile(),
    holidayAutoUpdate: Schema.boolean().default(true).volatile(),
    holidayUpdateUrl: Schema.string().default('').volatile(),
});
