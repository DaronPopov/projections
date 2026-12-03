// PROTOTYPE: the built-in projections' frame-free details modules, by renderer name. Each is a plain function of the
// extraction or comparison; the view's detail card calls the one for its renderer.
import type {DescribeItem} from '@githubnext/projections-renderer-sdk/protocol'
// The layer table lets the Inspector depend on renderer packages only to bundle them; a host calling a renderer
// package's code at run time is new, and the open question of where details modules live (see the design doc).
// eslint-disable-next-line import-x/no-extraneous-dependencies
import {describeItem as languageServer} from '@githubnext/projections-renderer-language-server/details'

export const describers: Readonly<Record<string, DescribeItem>> = {'language-server': languageServer}
