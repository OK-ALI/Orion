import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { ContinueWatchingEntry } from '@orion/shared/types';
import { useLibrary } from '../../context/LibraryContext';
import { useOrionTheme } from '../../context/ThemeContext';
import { decorativePresentationBorder } from '../appearance/appearanceStudioContrast';
import { resolveMotionPolicy } from '../../services/motionPolicy';
import { MediaCard } from '../../components/MediaCard';
import { MobilePageHeader } from '../../components/MobilePageHeader';
import { useOrionLibraryProfile } from '../account/LibraryProfileContext';
import { requestLibraryExchange, subscribeLibrarySelection, publishLibrarySelectionToolbar } from './libraryExchangeRequest';
import { LibraryGuide } from './LibraryGuide';
import { OrionDialog } from '../../components/OrionDialog';
import { ContinueWatchingCard } from './ContinueWatchingCard';
import { HistoryRow } from './HistoryRow';
import { historyEntryKey, selectLatestHistory } from './playbackLibrary';
import { savedItemWatchState } from './watchedState';
import { useResponsiveLayout } from '../../services/responsive';
import { getGridRenderBudget, getStackListRenderBudget } from '../../services/listPerformance';
import { usePerformanceProfile } from '../../context/PerformanceContext';
import { mmkvStorageAdapter } from '../../services/storageAdapter';
import { LibrarySortDialog } from './LibrarySortDialog';
import {
  MOBILE_LIBRARY_MEDIA_FILTERS,
  MOBILE_LIBRARY_SORT_KEY,
  MOBILE_LIBRARY_SORT_OPTIONS,
  MOBILE_LIBRARY_SORT_SHORT_LABELS,
  countMobileLibraryMediaTypes,
  filterMobileLibraryItems,
  filterMobileLibraryCollection,
  type MobileLibraryCollection,
  normalizeMobileLibrarySort,
  sortMobileLibraryItems,
  type MobileLibrarySort,
} from './librarySort';

type LibraryTab = 'saved' | 'continue' | 'history';
type SavedFilter = 'all' | 'unwatched' | 'watched';
type SavedMediaFilter = 'all' | 'movie' | 'tv';

export interface LibraryPagerState {
  activeTab: LibraryTab;
  targetTab: LibraryTab | null;
  gestureProgress: number;
  transitioning: boolean;
}

type LibraryDialogState = { type: 'clear' } | { type: 'remove'; historyKey: string } | null;

const SAVED_FILTERS: Array<{ id: SavedFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unwatched', label: 'Unwatched' },
  { id: 'watched', label: 'Watched' },
];

const TABS: Array<{ id: LibraryTab; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { id: 'saved', label: 'My List', icon: 'bookmark' },
  { id: 'continue', label: 'Continue', icon: 'play-circle' },
  { id: 'history', label: 'History', icon: 'time' },
];

function validTab(value: string | undefined): LibraryTab {
  return value === 'continue' || value === 'history' ? value : 'saved';
}

function savedItemKey(item: any) {
  return `${item.media_type || 'movie'}_${item.id}`;
}

export default function LibraryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; collection?: string; watchedFilter?: string; mediaFilter?: string }>();
  const { width, height, shortestEdge, isLandscape, isTablet } = useResponsiveLayout();
  const { theme, preferences, systemReducedMotion } = useOrionTheme();
  const motion = resolveMotionPolicy(preferences?.reducedMotion === true, systemReducedMotion);
  const { resolvedProfile } = usePerformanceProfile();
  const {
    saved, savedOrder, history, progress, watched,
    clearHistory, removeHistoryEntry, removeProgress, markProgressWatched,
    getContinueWatching, enrichPlaybackMetadata,
  } = useLibrary();
  const {session:selectionSession}=useOrionLibraryProfile();
  const [manualMode,setManualMode]=useState(false);
  const [manualKeys,setManualKeys]=useState<string[]>([]);
  const clearManual=useCallback(()=>{setManualMode(false);setManualKeys([]);},[]);
  const toggleManual=useCallback((key:string)=>setManualKeys(keys=>keys.includes(key)?keys.filter(k=>k!==key):[...keys,key]),[]);
  useEffect(()=>{clearManual();},[selectionSession,clearManual]);
  useEffect(()=>subscribeLibrarySelection(event=>{if(event==='shared')clearManual();else {setManualMode(true);setActiveTab('saved');}}),[clearManual]);
  useEffect(()=>{setManualKeys(keys=>{const kept=keys.filter(k=>!!saved[k]);return kept.length===keys.length?keys:kept;});},[saved]);
  const [activeTab, setActiveTab] = useState<LibraryTab>(() => validTab(params.tab));
  const toolbarOwner=useRef({}).current;
  const [toolbarHeight,setToolbarHeight]=useState(0);
  useEffect(()=>{if(manualMode&&activeTab==='saved')publishLibrarySelectionToolbar(toolbarOwner,toolbarHeight);
    return()=>publishLibrarySelectionToolbar(toolbarOwner,0);},[manualMode,activeTab,toolbarHeight,toolbarOwner]);
  const [collection,setCollection] = useState<MobileLibraryCollection>(() => params.collection==='shared'?'shared':'my-list');
  const [collectionOpen,setCollectionOpen] = useState(false);
  const [rootHeight,setRootHeight] = useState(height);
  const [tabFrame,setTabFrame] = useState({x:0,y:0,width:0,height:0});
  const [collectionAnchor,setCollectionAnchor] = useState({x:0,y:0,width:0,height:0});
  useEffect(() => {
    if (!collectionOpen) return;
    const back=BackHandler.addEventListener('hardwareBackPress',()=>{setCollectionOpen(false);return true;});
    return ()=>back.remove();
  },[collectionOpen]);
  useEffect(()=>{setCollectionOpen(false);},[width, isLandscape]);
  useEffect(()=>{if(!manualMode)return;const back=BackHandler.addEventListener('hardwareBackPress',()=>{if(collectionOpen)return false;clearManual();return true;});return()=>back.remove();},[manualMode,collectionOpen,clearManual]);
  const [savedFilter, setSavedFilter] = useState<SavedFilter>(()=>params.watchedFilter==='watched'||params.watchedFilter==='unwatched'?params.watchedFilter:'all');
  const [savedMediaFilter, setSavedMediaFilter] = useState<SavedMediaFilter>(()=>params.mediaFilter==='movie'||params.mediaFilter==='tv'?params.mediaFilter:'all');
  const [savedSort, setSavedSort] = useState<MobileLibrarySort>(() => (
    normalizeMobileLibrarySort(mmkvStorageAdapter.get(MOBILE_LIBRARY_SORT_KEY))
  ));
  const [sortDialogOpen, setSortDialogOpen] = useState(false);
  const [dialog, setDialog] = useState<LibraryDialogState>(null);

  useEffect(() => setActiveTab(validTab(params.tab)), [params.tab]);

  useEffect(() => { if(params.collection==='shared'||params.collection==='my-list')setCollection(params.collection); },[params.collection]);
  useEffect(()=>{if(params.mediaFilter==='all'||params.mediaFilter==='movie'||params.mediaFilter==='tv')setSavedMediaFilter(params.mediaFilter);},[params.mediaFilter]);
  useEffect(()=>{if(params.watchedFilter==='all'||params.watchedFilter==='watched'||params.watchedFilter==='unwatched')setSavedFilter(params.watchedFilter);},[params.watchedFilter]);
  const allSavedItems = useMemo(() => savedOrder.map(key=>saved[key]).filter(Boolean),[saved,savedOrder]);
  const sharedItems = useMemo(() => filterMobileLibraryCollection(allSavedItems,'shared'),[allSavedItems]);
  const savedItems = useMemo(() => filterMobileLibraryCollection(allSavedItems,collection),[allSavedItems,collection]);
  const collectionLabel=collection==='shared'?'Shared':'My List';
  const mediaFilterCounts = useMemo(
    () => countMobileLibraryMediaTypes(savedItems),
    [savedItems],
  );
  const sortedSavedItems = useMemo(
    () => sortMobileLibraryItems(savedItems, savedSort),
    [savedItems, savedSort],
  );
  const mediaFilteredSavedItems = useMemo(
    () => filterMobileLibraryItems(sortedSavedItems, savedMediaFilter),
    [savedMediaFilter, sortedSavedItems],
  );
  const savedWatchRows = useMemo(
    () => mediaFilteredSavedItems.map((item) => ({ item, state: savedItemWatchState(watched, item) })),
    [mediaFilteredSavedItems, watched],
  );
  const savedFilterCounts = useMemo(() => {
    const watchedCount = savedWatchRows.filter((entry) => entry.state === 'watched').length;
    return {
      all: savedWatchRows.length,
      unwatched: savedWatchRows.length - watchedCount,
      watched: watchedCount,
    } satisfies Record<SavedFilter, number>;
  }, [savedWatchRows]);
  const watchedSavedKeys = useMemo(
    () => new Set(savedWatchRows.filter((entry) => entry.state === 'watched').map((entry) => savedItemKey(entry.item))),
    [savedWatchRows],
  );
  const filteredSavedItems = useMemo(
    () => savedFilter === 'all'
      ? mediaFilteredSavedItems
      : savedWatchRows.filter((entry) => entry.state === savedFilter).map((entry) => entry.item),
    [mediaFilteredSavedItems, savedFilter, savedWatchRows],
  );
  const currentSortOption = MOBILE_LIBRARY_SORT_OPTIONS.find((option) => option.id === savedSort);
  const continueItems = useMemo(
    () => getContinueWatching(),
    [getContinueWatching, progress, watched],
  );
  const historyItems = useMemo(() => selectLatestHistory(history), [history]);

  useEffect(() => {
    const keys = new Set<string>();
    continueItems.slice(0, 16).forEach((entry) => {
      const presentation = entry.progress.presentation;
      if (!presentation.posterPath || !presentation.backdropPath) keys.add(entry.key);
    });
    historyItems.slice(0, 16).forEach((entry) => {
      const key = historyEntryKey(entry);
      if (key && progress[key] && (!entry.poster_path || !entry.backdrop_path)) keys.add(key);
    });
    keys.forEach((key) => { enrichPlaybackMetadata(key).catch(() => {}); });
  }, [continueItems, enrichPlaybackMetadata, historyItems, progress]);

  const horizontalPadding = shortestEdge < 360 ? 12 : isTablet ? 32 : 18;
  const columnCount = isTablet
    ? (width >= 900 ? 5 : 4)
    : (isLandscape ? 3 : width >= 390 ? 3 : 2);
  const gridGap = shortestEdge < 360 ? 8 : 12;
  const cardWidth = Math.max(112, (width - horizontalPadding * 2 - gridGap * (columnCount - 1)) / columnCount);
  const savedGridRenderBudget = useMemo(() => getGridRenderBudget(columnCount, resolvedProfile), [columnCount, resolvedProfile]);
  const stackListRenderBudget = useMemo(() => getStackListRenderBudget(resolvedProfile), [resolvedProfile]);

  const openDetails = (id: string | number, mediaType: 'movie' | 'tv') => {
    router.push({ pathname: '/media/[id]', params: { id: String(id), type: mediaType } });
  };

  const resumeProgress = (entry: ContinueWatchingEntry) => {
    const { mediaIdentity, presentation } = entry.progress;
    router.push({
      pathname: '/player/[id]',
      params: {
        id: String(mediaIdentity.id),
        type: mediaIdentity.mediaType,
        title: presentation.episodeTitle || mediaIdentity.title,
        seriesTitle: presentation.seriesTitle || (mediaIdentity.mediaType === 'tv' ? mediaIdentity.title : undefined),
        year: mediaIdentity.year ? String(mediaIdentity.year) : undefined,
        season: mediaIdentity.season ? String(mediaIdentity.season) : undefined,
        episode: mediaIdentity.episode ? String(mediaIdentity.episode) : undefined,
        episodeTitle: presentation.episodeTitle || undefined,
        posterPath: presentation.posterPath || undefined,
        backdropPath: presentation.backdropPath || undefined,
      },
    });
  };

  const resumeHistory = (item: any) => {
    const mediaType = item.media_type === 'tv' ? 'tv' : 'movie';
    router.push({
      pathname: '/player/[id]',
      params: {
        id: String(item.id), type: mediaType,
        title: item.episode_title || item.title || item.name,
        seriesTitle: mediaType === 'tv' ? (item.name || item.title) : undefined,
        year: item.year || undefined,
        season: item.season ? String(item.season) : undefined,
        episode: item.episode ? String(item.episode) : undefined,
        episodeTitle: item.episode_title || undefined,
        posterPath: item.poster_path || undefined,
        backdropPath: item.backdrop_path || undefined,
      },
    });
  };

  const emptyState = (icon: keyof typeof Ionicons.glyphMap, title: string, message: string) => (
    <View style={styles.emptyState}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.surface }]}>
        <Ionicons name={icon} size={30} color={theme.textMuted} />
      </View>
      <Text accessibilityRole="header" style={[styles.emptyTitle, { color: theme.text }]}>{title}</Text>
      <Text style={[styles.emptyMessage, { color: theme.textSecondary }]}>{message}</Text>
    </View>
  );

  const counts: Record<LibraryTab, number> = {
    saved: savedItems.length,
    continue: continueItems.length,
    history: historyItems.length,
  };

  const activeIndex = TABS.findIndex((tab) => tab.id === activeTab);
  const pagerX = useSharedValue(-activeIndex * width);
  const dragOrigin = useSharedValue(-activeIndex * width);
  const changeTab = useCallback((index: number) => {
    const next = TABS[Math.max(0, Math.min(TABS.length - 1, index))].id;
    setActiveTab(next);
    router.setParams({ tab: next });
  }, [router]);

  useEffect(() => {
    pagerX.value = withTiming(-activeIndex * width, { duration: motion.reduceMotion ? 0 : 210 });
  }, [activeIndex, pagerX, motion.reduceMotion, width]);

  const pagerGesture = Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-14, 14])
    .onBegin(() => { dragOrigin.value = -activeIndex * width; })
    .onUpdate((event) => {
      let next = dragOrigin.value + event.translationX;
      const min = -(TABS.length - 1) * width;
      if (next > 0) next *= 0.24;
      if (next < min) next = min + (next - min) * 0.24;
      pagerX.value = next;
    })
    .onEnd((event) => {
      const forward = event.translationX < -width * 0.18 || event.velocityX < -650;
      const backward = event.translationX > width * 0.18 || event.velocityX > 650;
      const target = Math.max(0, Math.min(TABS.length - 1, activeIndex + (forward ? 1 : backward ? -1 : 0)));
      pagerX.value = withTiming(-target * width, { duration: motion.reduceMotion ? 0 : 210 });
      if (target !== activeIndex) runOnJS(changeTab)(target);
    });
  const pagerStyle = useAnimatedStyle(() => ({ transform: [{ translateX: pagerX.value }] }));

  const historyAction = activeTab === 'history' && historyItems.length > 0 ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Clear watch history"
      onPress={() => setDialog({ type: 'clear' })}
      style={({ pressed }) => [styles.headerAction, { borderColor: theme.border, backgroundColor: theme.surface }, pressed && styles.pressed]}
    >
      <Ionicons name="trash-outline" size={19} color={theme.textSecondary} />
    </Pressable>
  ) : null;

  return (
    <View onLayout={event=>setRootHeight(event.nativeEvent.layout.height)} style={[styles.safeArea, { backgroundColor: theme.background }]}>
      <MobilePageHeader reserveFloatingTriggerInLandscape eyebrow="YOUR STORIES" title="Library" subtitle="Saved stories, progress and watch history." guide={!dialog && !sortDialogOpen ? <LibraryGuide /> : undefined} guideLeading={activeTab === 'saved' && !dialog && !sortDialogOpen ? <Pressable accessibilityRole="button" accessibilityLabel="Library management" onPress={() => requestLibraryExchange({kind:'menu',collection,filteredKeys:filteredSavedItems.map(savedItemKey),filterLabel:[collection==='shared'?'Shared':'',savedMediaFilter==='movie'?'Movies':savedMediaFilter==='tv'?'TV & Anime':'',savedFilter==='watched'?'Watched':savedFilter==='unwatched'?'Unwatched':''].filter(Boolean).join(' - ')||'All'})} style={styles.managementTarget}>{({pressed})=><View pointerEvents="none" accessible={false} style={[styles.managementBadge,{borderColor:theme.accent,backgroundColor:pressed?theme.surfaceHover:theme.accentSoft}]}><Ionicons name="ellipsis-horizontal" size={16} color={theme.accent}/></View>}</Pressable> : undefined} trailing={historyAction} />
      <View onLayout={event=>setTabFrame(event.nativeEvent.layout)} style={[styles.tabsFrame, styles.tabs, { paddingHorizontal: horizontalPadding }]} importantForAccessibility={collectionOpen?'no-hide-descendants':'auto'}>
          {TABS.map((tab, index) => {
            const active = activeTab === tab.id;
            const label = tab.id==='saved'?collectionLabel:tab.label;
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="tab"
                accessibilityLabel={`${label}, ${counts[tab.id]} items`}
                accessibilityHint={tab.id==='saved'?'Choose My List or Shared':`Shows ${tab.label.toLowerCase()} in Library`}
                accessibilityState={{ selected: active, ...(tab.id==='saved'?{expanded:collectionOpen}:{}) }}
                onLayout={tab.id==='saved'?event=>setCollectionAnchor(event.nativeEvent.layout):undefined}
                onPress={() => { if(tab.id==='saved'&&active&&collectionAnchor.width>0)setCollectionOpen(true);else {setCollectionOpen(false);changeTab(index);} }}
                style={({ pressed }) => [
                  styles.tab,
                  width < 430 && styles.tabCompact,
                  { backgroundColor: active ? theme.accentSoft : theme.surface, borderColor: active ? theme.accent : pressed ? theme.border : decorativePresentationBorder(theme) },
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons name={tab.id==='saved'&&collection==='shared'?'people-outline':tab.icon} size={tab.id==='saved'?14:18} color={active ? theme.accent : theme.textSecondary} />
                <Text style={[styles.tabText, { color: active ? theme.text : theme.textSecondary }]}>{label}</Text>
                <Text style={[styles.count, { color: active ? theme.accent : theme.textMuted }]}>{counts[tab.id]}</Text>
                {tab.id==='saved'&&<Ionicons name="chevron-down" size={12} color={active?theme.accent:theme.textSecondary}/>}
              </Pressable>
            );
          })}
      </View>

      <View style={styles.pagerViewport} importantForAccessibility={collectionOpen?'no-hide-descendants':'auto'}>
        <GestureDetector gesture={pagerGesture}>
          <Animated.View style={[styles.pagerStrip, { width: width * TABS.length }, pagerStyle]}>
            <View style={[styles.page, { width }]}>
              <FlatList
                key={`saved-${columnCount}`}
                data={filteredSavedItems}
                extraData={manualMode?manualKeys:null}
                numColumns={columnCount}
                keyExtractor={savedItemKey}
                initialNumToRender={savedGridRenderBudget.initialNumToRender}
                maxToRenderPerBatch={savedGridRenderBudget.maxToRenderPerBatch}
                windowSize={savedGridRenderBudget.windowSize}
                contentContainerStyle={[styles.listContent, { paddingHorizontal: horizontalPadding }]}
                columnWrapperStyle={{ gap: gridGap }}
                ListHeaderComponent={(
                  <View style={styles.savedFilterFrame}>
                    <View
                      style={[styles.savedControlDeck, { backgroundColor: theme.surface, borderColor: decorativePresentationBorder(theme) }]}
                    >
                      <View style={styles.savedControlRow}>
                        {MOBILE_LIBRARY_MEDIA_FILTERS.map((filter) => {
                          const active = savedMediaFilter === filter.id;
                          return (
                            <Pressable
                              key={filter.id}
                              accessibilityRole="tab"
                              accessibilityLabel={`${filter.label} ${collectionLabel} filter, ${mediaFilterCounts[filter.id]} titles`}
                              accessibilityHint={active ? `Shows all media in ${collectionLabel}` : `Shows only ${filter.label.toLowerCase()} in ${collectionLabel}`}
                              accessibilityState={{ selected: active }}
                              onPress={() => {
                                setSavedMediaFilter((current) => current === filter.id ? 'all' : filter.id);
                                router.setParams({mediaFilter:active?'all':filter.id});
                                AccessibilityInfo.announceForAccessibility(active
                                  ? `All media in ${collectionLabel}, ${savedItems.length} titles`
                                  : `${filter.label} in ${collectionLabel}, ${mediaFilterCounts[filter.id]} titles`);
                              }}
                              style={({ pressed }) => [
                                styles.savedControlCell,
                                {
                                  backgroundColor: active ? theme.accentSoft : 'transparent',
                                  borderColor: active ? theme.accent : 'transparent',
                                },
                                pressed && styles.pressed,
                              ]}
                            >
                              <Text numberOfLines={1} style={[styles.savedControlLabel, { color: active ? theme.text : theme.textSecondary }]}>
                                {filter.label}
                              </Text>
                              <Text style={[styles.savedControlCount, { color: active ? theme.accent : theme.textMuted }]}>
                                {mediaFilterCounts[filter.id]}
                              </Text>
                            </Pressable>
                          );
                        })}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={'Sort '+collectionLabel+': ' + currentSortOption?.label}
                          accessibilityHint={`Opens ${collectionLabel} sort options`}
                          onPress={() => setSortDialogOpen(true)}
                          style={({ pressed }) => [
                            styles.savedControlCell,
                            styles.sortControlCell,
                            { backgroundColor: theme.background, borderColor: theme.border },
                            pressed && styles.pressed,
                          ]}
                        >
                          <Ionicons name="swap-vertical" size={16} color={theme.accent} />
                          <Text numberOfLines={1} style={[styles.sortControlLabel, { color: theme.text }]}>
                            {MOBILE_LIBRARY_SORT_SHORT_LABELS[savedSort]}
                          </Text>
                          <Ionicons name="chevron-down" size={14} color={theme.textMuted} />
                        </Pressable>
                      </View>
                      <View style={[styles.savedControlDivider, { backgroundColor: decorativePresentationBorder(theme) }]} />
                      <View style={styles.savedControlRow}>
                        {SAVED_FILTERS.map((filter) => {
                          const active = savedFilter === filter.id;
                          return (
                            <Pressable
                              key={filter.id}
                              accessibilityRole="tab"
                              accessibilityLabel={`${filter.label} ${collectionLabel} filter, ${savedFilterCounts[filter.id]} titles`}
                              accessibilityHint={`Shows ${filter.label.toLowerCase()} titles in ${collectionLabel}`}
                              accessibilityState={{ selected: active }}
                              onPress={() => {
                                setSavedFilter(filter.id);
                                router.setParams({watchedFilter:filter.id});
                                AccessibilityInfo.announceForAccessibility(`${filter.label} ${collectionLabel} filter, ${savedFilterCounts[filter.id]} titles`);
                              }}
                              style={({ pressed }) => [
                                styles.savedControlCell,
                                {
                                  backgroundColor: active ? theme.accentSoft : 'transparent',
                                  borderColor: active ? theme.accent : 'transparent',
                                },
                                pressed && styles.pressed,
                              ]}
                            >
                              <Text numberOfLines={1} style={[styles.savedControlLabel, { color: active ? theme.text : theme.textSecondary }]}>
                                {filter.label}
                              </Text>
                              <Text style={[styles.savedControlCount, { color: active ? theme.accent : theme.textMuted }]}>
                                {savedFilterCounts[filter.id]}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  </View>
                )}
                ListEmptyComponent={
                  savedFilter === 'all'
                    ? (collection==='shared'?emptyState('people-outline','Stories shared with you','Open a story someone sends you to add it here.'):emptyState('bookmark-outline', 'Your list is ready for its first story', 'Save a movie or series and it will appear here.'))
                    : savedFilter === 'watched'
                      ? emptyState('checkmark-circle-outline', 'No watched titles', 'Finished titles appear here.')
                      : emptyState('sparkles-outline', 'All caught up', 'Everything in My List is watched.')
                }
                renderItem={({ item }) => (
                  <View style={{width:cardWidth}}>
                  <MediaCard
                    item={item}
                    watched={watchedSavedKeys.has(savedItemKey(item))}
                    trailingMetadataSpace
                    selectionMode={manualMode}
                    selectedForShare={manualKeys.includes(savedItemKey(item))}
                    width={cardWidth}
                    height={cardWidth * 1.52 + 20}
                    style={{ marginRight: 0, marginBottom: 0 }}
                    onPress={() => manualMode?toggleManual(savedItemKey(item)):openDetails(item.id, item.media_type === 'tv' ? 'tv' : 'movie')}
                  />
                  <Pressable accessibilityRole={manualMode?'checkbox':'button'} accessibilityLabel={`${manualMode?'Select':'Share'} ${item.title || item.name || 'title'}`} accessibilityHint={manualMode?'Select or deselect this story.':'Hold to select multiple titles.'} accessibilityState={manualMode?{checked:manualKeys.includes(savedItemKey(item))}:{}} onPress={() => manualMode?toggleManual(savedItemKey(item)):requestLibraryExchange({kind:'title',keys:[savedItemKey(item)]})} onLongPress={()=>{if(!manualMode){setManualMode(true);setManualKeys([savedItemKey(item)]);}}} accessibilityActions={manualMode?[]:[{name:'longpress',label:'Select multiple titles'}]} onAccessibilityAction={event=>{if(!manualMode&&event.nativeEvent.actionName==='longpress'){setManualMode(true);setManualKeys([savedItemKey(item)]);}}} style={({pressed})=>[styles.titleShareTarget,pressed&&styles.pressed]}><View pointerEvents="none" style={[styles.titleShareBadge,{backgroundColor:theme.accentSoft,borderColor:theme.border}]}><Ionicons name={manualMode?(manualKeys.includes(savedItemKey(item))?'checkmark':'ellipse-outline'):'share-social-outline'} size={13} color={theme.accent}/></View></Pressable>
                  </View>
                )}
              />
            </View>
            <View style={[styles.page, { width }]}>
              <FlatList
                data={continueItems}
                keyExtractor={(entry) => entry.key}
                initialNumToRender={stackListRenderBudget.initialNumToRender}
                maxToRenderPerBatch={stackListRenderBudget.maxToRenderPerBatch}
                windowSize={stackListRenderBudget.windowSize}
                contentContainerStyle={[styles.listContent, styles.continueList, { paddingHorizontal: horizontalPadding }]}
                ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
                ListEmptyComponent={emptyState('play-circle-outline', 'Nothing waiting to resume', 'Watch 30 seconds to see it here.')}
                renderItem={({ item }) => (
                  <ContinueWatchingCard
                    entry={item}
                    presentation="library-full"
                    onResume={() => resumeProgress(item)}
                    onOpenDetails={() => openDetails(item.progress.mediaIdentity.id, item.progress.mediaIdentity.mediaType)}
                    onRemove={() => removeProgress(item.key)}
                    onMarkWatched={() => markProgressWatched(item.key)}
                  />
                )}
              />
            </View>
            <View style={[styles.page, { width }]}>
              <FlatList
                data={historyItems}
                keyExtractor={(item) => item._key}
                initialNumToRender={stackListRenderBudget.initialNumToRender}
                maxToRenderPerBatch={stackListRenderBudget.maxToRenderPerBatch}
                windowSize={stackListRenderBudget.windowSize}
                contentContainerStyle={[styles.listContent, styles.historyList, { paddingHorizontal: horizontalPadding }]}
                ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
                ListEmptyComponent={emptyState('time-outline', 'No watch history', 'What you watch appears here.')}
                renderItem={({ item }) => (
                  <HistoryRow
                    item={item}
                    onResume={() => resumeHistory(item)}
                    onOpenDetails={() => openDetails(item.id, item.media_type === 'tv' ? 'tv' : 'movie')}
                    onRemove={() => setDialog({ type: 'remove', historyKey: item._key })}
                  />
                )}
              />
            </View>
          </Animated.View>
        </GestureDetector>
      </View>

      {manualMode && activeTab==='saved' && <View onLayout={e=>setToolbarHeight(e.nativeEvent.layout.height)} style={{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8,paddingHorizontal:horizontalPadding,paddingVertical:8,backgroundColor:theme.elevated,borderTopWidth:1,borderColor:theme.border}}>
        <Text accessibilityLiveRegion="polite" style={{flex:1,color:theme.text,fontWeight:'700'}}>{manualKeys.length} selected</Text>
        <Pressable accessibilityRole="button" onPress={clearManual} style={{minHeight:44,justifyContent:'center',paddingHorizontal:8}}><Text style={{color:theme.textSecondary}}>Cancel</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{disabled:!manualKeys.length}} disabled={!manualKeys.length} onPress={()=>requestLibraryExchange({kind:'selected',keys:manualKeys})} style={{minHeight:44,justifyContent:'center',paddingHorizontal:14,borderRadius:12,backgroundColor:theme.accentSoft}}><Text style={{color:theme.accent,fontWeight:'700'}}>Share ({manualKeys.length})</Text></Pressable>
      </View>}
      {collectionOpen && <View style={styles.collectionOverlay} accessibilityViewIsModal>
        <Pressable style={StyleSheet.absoluteFill} onPress={()=>setCollectionOpen(false)} accessibilityRole="button" accessibilityLabel="Close collection menu" />
        <Animated.View entering={motion.reduceMotion?undefined:FadeIn.duration(150)} style={[styles.collectionMenu,{
          left: Math.max(8,tabFrame.x+collectionAnchor.x), top: Math.min(tabFrame.y+collectionAnchor.y+collectionAnchor.height+5,Math.max(8,rootHeight-132)),
          maxHeight:Math.max(44,rootHeight-Math.min(tabFrame.y+collectionAnchor.y+collectionAnchor.height+5,Math.max(8,rootHeight-132))-8),
          width: Math.min(Math.max(collectionAnchor.width,180),Math.max(0,width-tabFrame.x-collectionAnchor.x-12)),
          backgroundColor:theme.elevated,borderColor:decorativePresentationBorder(theme),
        }]}>
          <ScrollView keyboardShouldPersistTaps="handled">{([{id:'my-list',label:'My List',count:allSavedItems.length,icon:'bookmark-outline'},{id:'shared',label:'Shared',count:sharedItems.length,icon:'people-outline'}] as const).map(option=>{
            const selected=collection===option.id;
            return <Pressable key={option.id} accessibilityRole="radio" accessibilityState={{checked:selected}} accessibilityLabel={`${option.label}, ${option.count} titles`}
              onPress={()=>{setCollection(option.id);router.setParams({collection:option.id});setCollectionOpen(false);}}
              style={({pressed})=>[styles.collectionOption,{backgroundColor:selected?theme.accentSoft:pressed?theme.surfaceHover:theme.elevated}]}>
              <Ionicons name={option.icon} size={17} color={selected?theme.accent:theme.textSecondary}/>
              <Text style={[styles.collectionLabel,{color:theme.text}]}>{option.label}</Text>
              <Text style={[styles.count,{color:theme.textSecondary}]}>{option.count}</Text>
              {selected&&<Ionicons name="checkmark" size={15} color={theme.accent}/>}
            </Pressable>;
          })}</ScrollView>
        </Animated.View>
      </View>}
      <LibrarySortDialog
        eyebrow={collectionLabel.toUpperCase()}
        visible={sortDialogOpen}
        selected={savedSort}
        onDismiss={() => setSortDialogOpen(false)}
        onSelect={(sort) => {
          setSavedSort(sort);
          mmkvStorageAdapter.set(MOBILE_LIBRARY_SORT_KEY, sort);
          setSortDialogOpen(false);
          const label = MOBILE_LIBRARY_SORT_OPTIONS.find((option) => option.id === sort)?.label || 'Custom order';
          AccessibilityInfo.announceForAccessibility('My List sorted by ' + label + '.');
        }}
      />
      <OrionDialog
        visible={dialog?.type === 'clear'}
        title="Clear watch history?"
        message="This removes History only. My List, watched state and playback progress stay unchanged."
        icon="trash-outline"
        onDismiss={() => setDialog(null)}
        actions={[
          { label: 'Cancel', role: 'cancel', onPress: () => setDialog(null) },
          { label: 'Clear History', role: 'destructive', onPress: () => { clearHistory(); setDialog(null); } },
        ]}
      />
      <OrionDialog
        visible={dialog?.type === 'remove'}
        title="Remove from History?"
        message="Playback progress and watched state will remain unchanged."
        icon="trash-outline"
        onDismiss={() => setDialog(null)}
        actions={[
          { label: 'Cancel', role: 'cancel', onPress: () => setDialog(null) },
          { label: 'Remove', role: 'destructive', onPress: () => { if (dialog?.type === 'remove') removeHistoryEntry(dialog.historyKey); setDialog(null); } },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  tabsFrame: { paddingBottom: 12 },
  collectionOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 50 },
  collectionMenu: { position:'absolute', borderWidth:1, borderRadius:16, padding:4, gap:2, elevation:12, shadowColor:'#000', shadowOpacity:0.24, shadowRadius:12, shadowOffset:{width:0,height:5} },
  collectionOption: { minHeight:44, paddingHorizontal:10, paddingVertical:7, flexDirection:'row', alignItems:'center', gap:8, borderRadius:12 },
  collectionLabel: { flex:1, flexShrink:1, fontWeight:'700', fontSize:14 },
  managementTarget: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  managementBadge: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  titleShareTarget: { position: 'absolute', bottom: 0, right: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  titleShareBadge: { width: 20, height: 20, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  headerAction: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { flex: 1, minHeight: 46, borderWidth: 1, borderRadius: 23, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  tabCompact: { paddingHorizontal: 5, gap: 4 },
  tabText: { fontSize: 14, fontWeight: '700', flexShrink:1 },
  count: { fontSize: 12, fontWeight: '800', minWidth: 12, textAlign: 'center' },
  pagerViewport: { flex: 1, overflow: 'hidden' },
  pagerStrip: { flex: 1, flexDirection: 'row' },
  page: { flex: 1 },
  listContent: { paddingTop: 12, paddingBottom: 96, flexGrow: 1 },
  savedFilterFrame: { width: '100%', marginBottom: 14 },
  savedControlDeck: { width: '100%', maxWidth: 620, alignSelf: 'center', borderWidth: 1, borderRadius: 24, padding: 3 },
  savedControlRow: { width: '100%', flexDirection: 'row', gap: 3 },
  savedControlDivider: { height: StyleSheet.hairlineWidth, marginHorizontal: 8, marginVertical: 3 },
  savedControlCell: { flex: 1, minWidth: 0, minHeight: 44, borderWidth: 1, borderRadius: 21, paddingHorizontal: 5, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  sortControlCell: { paddingHorizontal: 4 },
  savedControlLabel: { minWidth: 0, flexShrink: 1, fontSize: 12, fontWeight: '800' },
  savedControlCount: { minWidth: 14, fontSize: 11, fontWeight: '900', textAlign: 'center' },
  sortControlLabel: { minWidth: 0, flexShrink: 1, fontSize: 12, fontWeight: '800' },
  continueList: { width: '100%', maxWidth: 880, alignSelf: 'center' },
  historyList: { width: '100%', maxWidth: 980, alignSelf: 'center' },
  emptyState: { minHeight: 300, paddingHorizontal: 28, alignItems: 'center', justifyContent: 'center' },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  emptyTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center', marginBottom: 7 },
  emptyMessage: { maxWidth: 380, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  pressed: { opacity: 0.7 },
});
